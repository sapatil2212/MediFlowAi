// @vitest-environment node
//
// Reviews data access: tenant isolation, public token resolution and page-view
// dedupe. The database is mocked; no real rows are read or written.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock, queryOneMock, executeMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  queryOneMock: vi.fn(),
  executeMock: vi.fn(),
}));
vi.mock("./db", () => ({
  query: (...a: unknown[]) => queryMock(...a),
  queryOne: (...a: unknown[]) => queryOneMock(...a),
  execute: (...a: unknown[]) => executeMock(...a),
}));

import { isShownPlatform } from "./reviews-model";
import {
  ReviewsRepo,
  __resetRateLimitsForTests,
  generateReviewToken,
  rateLimit,
  resolvePublicToken,
} from "./reviews.server";

const businessRow = (over: Record<string, unknown> = {}) => ({
  id: "biz-1",
  tenantId: "tenant-a",
  name: "Sunrise",
  services: "[]",
  socialLinks: JSON.stringify([
    { platform: "instagram", url: "https://www.instagram.com/sunrise/" },
  ]),
  defaultLanguage: "en",
  status: "active",
  publicToken: "BizToken_1234567890abcd",
  ...over,
});

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue([]);
  queryOneMock.mockReset().mockResolvedValue(null);
  executeMock.mockReset().mockResolvedValue({ affectedRows: 1 });
  __resetRateLimitsForTests();
});

describe("tenant isolation", () => {
  it("scopes every statement of the repo to its own tenant", async () => {
    const repo = new ReviewsRepo("tenant-a");
    await repo.listBusinesses();
    await repo.getBusiness("biz-x");
    await repo.getQrCode("qr-x");
    await repo.listQrCodes({ businessId: "biz-x" });
    await repo.listCampaigns();
    await repo.deleteQrCode("qr-x");
    await repo.deleteBusiness("biz-x");
    await repo.countAiRequestsSince("biz-x", new Date());
    await repo.overview(30);
    const calls = [...queryMock.mock.calls, ...queryOneMock.mock.calls, ...executeMock.mock.calls];
    expect(calls.length).toBeGreaterThan(8);
    for (const [sql, params] of calls) {
      expect(String(sql)).toMatch(/tenantId = \?/);
      expect(params).toContain("tenant-a");
      expect(params).not.toContain("tenant-b");
    }
  });

  it("cannot read another tenant's QR code", async () => {
    // The database only returns a row when the tenant matches.
    queryOneMock.mockImplementation(async (_sql: string, params: unknown[]) =>
      params[0] === "tenant-b"
        ? { id: "qr-1", businessId: "biz-1", token: "t", status: "active" }
        : null,
    );
    expect(await new ReviewsRepo("tenant-a").getQrCode("qr-1")).toBeNull();
    expect(await new ReviewsRepo("tenant-b").getQrCode("qr-1")).not.toBeNull();
  });

  it("refuses to run without a tenant", () => {
    expect(() => new ReviewsRepo("")).toThrow();
  });
});

describe("resolvePublicToken", () => {
  it("resolves an active QR code to its own tenant and business", async () => {
    queryOneMock
      .mockResolvedValueOnce({
        qrId: "qr-1",
        tenantId: "tenant-a",
        businessId: "biz-1",
        campaignId: null,
      })
      .mockResolvedValueOnce(businessRow());
    const r = await resolvePublicToken("QrToken_1234567890abcd");
    expect(r).toMatchObject({ tenantId: "tenant-a", qrCodeId: "qr-1" });
    expect(r!.business.name).toBe("Sunrise");
  });

  it("falls back to the business public token", async () => {
    queryOneMock
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "biz-1", tenantId: "tenant-a" })
      .mockResolvedValueOnce(businessRow());
    const r = await resolvePublicToken("BizToken_1234567890abcd");
    expect(r).toMatchObject({ tenantId: "tenant-a", qrCodeId: null });
  });

  it("returns nothing for a deleted or inactive QR and no business token", async () => {
    queryOneMock.mockResolvedValue(null);
    expect(await resolvePublicToken("Unknown_1234567890abcd")).toBeNull();
  });

  it("returns nothing when the QR code's campaign is paused or deleted", async () => {
    queryOneMock.mockResolvedValueOnce({
      qrId: "qr-1",
      tenantId: "tenant-a",
      businessId: "biz-1",
      campaignId: "c-1",
      campaignStatus: "paused",
    });
    expect(await resolvePublicToken("QrToken_1234567890abcd")).toBeNull();
    queryOneMock.mockResolvedValueOnce({
      qrId: "qr-1",
      tenantId: "tenant-a",
      businessId: "biz-1",
      campaignId: "c-1",
      campaignStatus: "active",
      campaignDeletedAt: new Date(),
    });
    expect(await resolvePublicToken("QrToken_1234567890abcd")).toBeNull();
  });

  it("returns nothing when the business is inactive or deleted", async () => {
    queryOneMock
      .mockResolvedValueOnce({
        qrId: "qr-1",
        tenantId: "tenant-a",
        businessId: "biz-1",
        campaignId: null,
      })
      .mockResolvedValueOnce(businessRow({ status: "inactive" }));
    expect(await resolvePublicToken("QrToken_1234567890abcd")).toBeNull();
    queryOneMock
      .mockResolvedValueOnce({
        qrId: "qr-1",
        tenantId: "tenant-a",
        businessId: "biz-1",
        campaignId: null,
      })
      .mockResolvedValueOnce(null); // getBusiness filters deletedAt IS NULL
    expect(await resolvePublicToken("QrToken_1234567890abcd")).toBeNull();
  });
});

describe("events", () => {
  it("counts a page view once per visitor and QR within 30 minutes", async () => {
    const repo = new ReviewsRepo("tenant-a");
    const ev = {
      businessId: "biz-1",
      campaignId: null,
      qrCodeId: "qr-1",
      visitorId: "a".repeat(32),
      eventType: "page_view" as const,
    };
    queryOneMock.mockResolvedValueOnce(null);
    expect(await repo.recordEvent(ev)).toEqual({ recorded: true });
    queryOneMock.mockResolvedValueOnce({ id: "ev-1" });
    expect(await repo.recordEvent(ev)).toEqual({ recorded: false });
    expect(executeMock).toHaveBeenCalledTimes(1);
    // Other events are never deduped.
    await repo.recordEvent({ ...ev, eventType: "rating_selected", rating: 2 });
    expect(executeMock).toHaveBeenCalledTimes(2);
  });

  it("only accepts social clicks for platforms the business shows", () => {
    const links = [{ platform: "instagram" as const, url: "https://www.instagram.com/x/" }];
    expect(isShownPlatform(links, "instagram")).toBe(true);
    expect(isShownPlatform(links, "facebook")).toBe(false);
    expect(isShownPlatform(links, "myspace")).toBe(false);
  });
});

describe("tokens and rate limits", () => {
  it("generates unguessable url-safe tokens", () => {
    const a = generateReviewToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(generateReviewToken()).not.toBe(a);
  });

  it("limits calls per key within the window", () => {
    expect(rateLimit("k", 2)).toBe(true);
    expect(rateLimit("k", 2)).toBe(true);
    expect(rateLimit("k", 2)).toBe(false);
    expect(rateLimit("other", 2)).toBe(true);
  });
});
