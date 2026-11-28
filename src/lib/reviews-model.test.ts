// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildDraftPrompt,
  cleanDrafts,
  isValidReviewToken,
  normalizeSocialLink,
  parseDraftsReply,
  sanitizeSocialLinks,
  validateGoogleReviewUrl,
  validateLogoUrl,
} from "./reviews-model";

describe("validateGoogleReviewUrl", () => {
  it.each([
    ["https://g.page/r/CbX9abc123/review", "short_link", "https://g.page/r/CbX9abc123/review"],
    ["g.page/r/CbX9abc123", "short_link", "https://g.page/r/CbX9abc123/review"],
    ["http://g.co/kgs/AbCd12", "short_link", "https://g.co/kgs/AbCd12"],
    ["https://maps.app.goo.gl/xYz123AbC", "short_link", "https://maps.app.goo.gl/xYz123AbC"],
    [
      "https://www.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4",
      "write_review",
      "https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4",
    ],
    [
      "https://search.google.co.in/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4&x=1",
      "write_review",
      "https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4",
    ],
    ["https://www.google.com/maps/place/Sunrise+Clinic", "maps", null],
    ["https://www.google.com/search?q=sunrise+clinic", "search", null],
    ["https://www.google.co.in/search?q=x#lrd=0x1:0x2,3", "search", null],
  ])("accepts %s", (input, kind, normalized) => {
    const r = validateGoogleReviewUrl(input);
    expect(r.valid).toBe(true);
    expect(r.kind).toBe(kind);
    if (normalized) expect(r.normalized).toBe(normalized);
    expect(r.normalized!.startsWith("https://")).toBe(true);
  });

  it.each([
    "",
    "https://evil.com/g.page/r/abc/review",
    "https://google.com.evil.com/maps",
    "https://notgoogle.com/maps",
    "https://user:pass@www.google.com/maps",
    "https://www.google.com:8443/maps",
    "javascript:alert(1)",
    "https://goo.gl/abc",
    "https://www.google.com/",
    "https://www.google.com/local/writereview",
    "https://g.page/yourbiz",
    `https://www.google.com/maps/${"a".repeat(2100)}`,
  ])("rejects %s", (input) => {
    const r = validateGoogleReviewUrl(input);
    expect(r.valid).toBe(false);
    expect(r.normalized).toBeNull();
    expect(r.reason).toBeTruthy();
  });
});

describe("normalizeSocialLink", () => {
  it("builds canonical links from handles and numbers", () => {
    expect(normalizeSocialLink("instagram", "@sunrise.clinic")).toEqual({
      ok: true,
      url: "https://www.instagram.com/sunrise.clinic/",
    });
    expect(normalizeSocialLink("x", "sunrise")).toEqual({ ok: true, url: "https://x.com/sunrise" });
    expect(normalizeSocialLink("whatsapp", "+91 98765 43210")).toEqual({
      ok: true,
      url: "https://wa.me/919876543210",
    });
    expect(normalizeSocialLink("whatsapp", "9876543210")).toEqual({
      ok: true,
      url: "https://wa.me/919876543210",
    });
  });

  it("adds the subscribe prompt to YouTube channel links", () => {
    const a = normalizeSocialLink("youtube", "@sunriseclinic");
    expect(a).toEqual({
      ok: true,
      url: "https://www.youtube.com/@sunriseclinic?sub_confirmation=1",
    });
    const b = normalizeSocialLink("youtube", "https://www.youtube.com/channel/UC123");
    expect(b.ok && b.url).toBe("https://www.youtube.com/channel/UC123?sub_confirmation=1");
    const video = normalizeSocialLink("youtube", "https://www.youtube.com/watch?v=abc");
    expect(video.ok && video.url).toBe("https://www.youtube.com/watch?v=abc");
  });

  it("rejects links on the wrong host", () => {
    expect(normalizeSocialLink("instagram", "https://evil.com/sunrise").ok).toBe(false);
    expect(normalizeSocialLink("facebook", "https://facebook.com.evil.io/x").ok).toBe(false);
    expect(normalizeSocialLink("whatsapp", "https://wa.example.com/123").ok).toBe(false);
    expect(normalizeSocialLink("instagram", "https://m.instagram.com/x").ok).toBe(true);
  });

  it("allows any public website but not localhost or IPs", () => {
    expect(normalizeSocialLink("website", "www.sunrise.in")).toEqual({
      ok: true,
      url: "https://www.sunrise.in/",
    });
    expect(normalizeSocialLink("website", "http://localhost:3000").ok).toBe(false);
    expect(normalizeSocialLink("website", "https://192.168.1.10/").ok).toBe(false);
    expect(normalizeSocialLink("website", "https://intranet.local/").ok).toBe(false);
  });

  it("sanitizes to known platforms, one each, in display order", () => {
    expect(
      sanitizeSocialLinks([
        { platform: "website", url: "https://a.com" },
        { platform: "instagram", url: "@one" },
        { platform: "instagram", url: "@two" },
        { platform: "myspace", url: "https://myspace.com/x" },
        { platform: "facebook", url: "https://evil.com/x" },
      ]),
    ).toEqual([
      { platform: "instagram", url: "https://www.instagram.com/one/" },
      { platform: "website", url: "https://a.com/" },
    ]);
  });
});

describe("cleanDrafts", () => {
  it("drops praise from a 1–2 star review", () => {
    const out = cleanDrafts(
      [
        "The service was excellent and I highly recommend it.",
        "I waited for over an hour and nobody explained the delay.",
        "Best clinic in town!",
      ],
      { rating: 1 },
    );
    expect(out).toEqual(["I waited for over an hour and nobody explained the delay."]);
  });

  it("keeps praise for a 5 star review", () => {
    expect(cleanDrafts(["The staff were excellent and very kind."], { rating: 5 })).toHaveLength(1);
  });

  it("strips links, emails, phone numbers and hashtags", () => {
    expect(
      cleanDrafts(
        [
          "Visit www.example.com for more.",
          "Mail me at a@b.com if needed please.",
          "Call 98765 43210 to book an appointment.",
          "Great visit today #happy",
          "A short, calm and clear visit overall.",
          "ok",
        ],
        { rating: 4 },
      ),
    ).toEqual(["A short, calm and clear visit overall."]);
  });

  it("trims to the maximum, dedupes and caps the count", () => {
    const long = "Clear and helpful. ".repeat(100);
    const out = cleanDrafts(
      [long, "Same text here.", "same text here.", "Third one is here.", "Fourth one is here."],
      {
        rating: 4,
        count: 3,
      },
    );
    expect(out[0].length).toBeLessThanOrEqual(1000);
    expect(out).toHaveLength(3);
  });

  it("parses model replies with or without code fences", () => {
    expect(parseDraftsReply('```json\n{"drafts":["a","b"]}\n```')).toEqual(["a", "b"]);
    expect(parseDraftsReply('Here: {"drafts":["x"]} done')).toEqual(["x"]);
    expect(parseDraftsReply("nothing")).toEqual([]);
  });
});

describe("prompt and helpers", () => {
  it("states the low-rating rule and the customer's words", () => {
    const { system, prompt } = buildDraftPrompt({
      business: { name: "Sunrise", services: ["Dental"] },
      rating: 2,
      language: "hi",
      feedback: "Long wait",
    });
    expect(system).toMatch(/No praise/);
    expect(system).toMatch(/Devanagari/);
    expect(prompt).toMatch(/Long wait/);
  });

  it("validates tokens and logos", () => {
    expect(isValidReviewToken("abcDEF123_-abcdefXYZ")).toBe(true);
    expect(isValidReviewToken("short")).toBe(false);
    expect(isValidReviewToken("../../etc/passwd/xxxxxxxxx")).toBe(false);
    expect(validateLogoUrl("data:image/png;base64,AAAA")).toEqual({
      ok: true,
      value: "data:image/png;base64,AAAA",
    });
    expect(validateLogoUrl("data:image/svg+xml;base64,AAAA").ok).toBe(false);
    expect(validateLogoUrl("").ok).toBe(true);
  });
});
