// @vitest-environment node
//
// Catalog reconciliation and submission tests. Meta management calls and all
// repositories are test doubles; no production WABA or database is contacted.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { createMessageTemplateMock } = vi.hoisted(() => ({
  createMessageTemplateMock: vi.fn(),
}));

vi.mock("./db", () => ({
  execute: vi.fn(async () => ({ affectedRows: 1, insertId: null })),
  query: vi.fn(async () => []),
  queryOne: vi.fn(async () => null),
}));

vi.mock("./whatsapp-cloud", () => ({
  resolveCloudConfig: vi.fn(async () => ({
    wabaId: "waba-catalog-test",
    phoneNumberId: "phone-test",
    accessToken: "test-token",
    appSecret: null,
    verifyToken: null,
    apiVersion: "v21.0",
    isEnabled: true,
    source: "env",
  })),
  createMessageTemplate: (...args: unknown[]) => createMessageTemplateMock(...args),
  listMessageTemplates: vi.fn(async () => ({ ok: true, data: { data: [] } })),
  getMessageTemplate: vi.fn(),
  editMessageTemplate: vi.fn(),
  deleteMessageTemplate: vi.fn(),
}));

import { catalogEntryToDraft, findCatalogTemplate, type CatalogTemplate } from "./notify-catalog";
import { __setNotifyRepoForTests } from "./notify-repo";
import { createInMemoryNotifyRepo } from "./notify-repo.memory";
import {
  activateCatalogRoutes,
  catalogState,
  contentMatches,
  planCatalog,
  prepareCatalogDrafts,
  refreshCatalogFromMeta,
  submitCatalogTemplates,
} from "./notify-template-catalog";
import { __setTemplateRepoForTests } from "./wa-template-repo";
import { createInMemoryTemplateRepo, type InMemoryTemplateRepo } from "./wa-template-repo.memory";

let repo: InMemoryTemplateRepo;

function entry(name: string, language = "en_US"): CatalogTemplate {
  const found = findCatalogTemplate(name, language);
  if (!found) throw new Error(`Missing catalog entry ${name}/${language}`);
  return found;
}

async function seed(
  catalogEntry: CatalogTemplate,
  state: {
    status?: string | null;
    category?: string | null;
    metaId?: string | null;
    bodyText?: string;
    uncertain?: boolean;
  } = {},
) {
  const draft = catalogEntryToDraft(catalogEntry);
  const row = await repo.createDraft({
    ...draft,
    bodyText: state.bodyText ?? draft.bodyText,
    notifyKind: catalogEntry.kinds[0] ?? null,
    source: "META",
    actorId: "test",
  });
  if (state.metaId !== null && (state.metaId || state.status)) {
    await repo.applyMetaState(row.id, {
      metaTemplateId: state.metaId ?? `meta-${catalogEntry.name}`,
      metaStatus: state.status ?? "APPROVED",
      metaCategory: state.category ?? "UTILITY",
      messagingAccountId: "waba-catalog-test",
      localState: "SUBMITTED",
      lastSyncedAt: new Date("2026-10-27T00:00:00Z"),
    });
  }
  if (state.uncertain) {
    await repo.claimOp(row.id, "CREATE", "test");
    await repo.setOpState(row.id, "UNCERTAIN");
  }
  return repo.getById(row.id);
}

beforeEach(() => {
  repo = createInMemoryTemplateRepo();
  __setTemplateRepoForTests(repo);
  __setNotifyRepoForTests(createInMemoryNotifyRepo());
  createMessageTemplateMock.mockReset();
});

afterEach(() => {
  __setTemplateRepoForTests(null);
  __setNotifyRepoForTests(null);
  vi.restoreAllMocks();
});

describe("catalog plan", () => {
  it("distinguishes actual Meta state, category and content without inventing approval", async () => {
    const approved = entry("appointment_booked");
    const pending = entry("salon_booking_confirmed");
    const rejected = entry("gym_session_confirmed");
    const reclassified = entry("coaching_session_confirmed");
    const mismatch = entry("restaurant_reservation_confirmed");
    const draft = entry("booking_confirmed");
    const uncertain = entry("clinic_booking_confirmed");

    const approvedRow = await seed(approved, { status: "APPROVED" });
    await seed(pending, { status: "PENDING" });
    await seed(rejected, { status: "REJECTED" });
    await seed(reclassified, { status: "APPROVED", category: "MARKETING" });
    const mismatchRow = await seed(mismatch, {
      status: "APPROVED",
      bodyText: `${mismatch.bodyText} Changed after approval.`,
    });
    await seed(draft, { metaId: null });
    await seed(uncertain, { metaId: null, uncertain: true });

    expect(contentMatches(approved, approvedRow!)).toBe(true);
    expect(contentMatches(mismatch, mismatchRow!)).toBe(false);
    expect(catalogState(approved, approvedRow!)).toBe("approved");
    expect(catalogState(entry("salon_booking_rescheduled"), null)).toBe("missing");

    const plan = await planCatalog();
    const states = new Map(plan.rows.map((row) => [row.name, row.state]));
    expect(states.get(approved.name)).toBe("approved");
    expect(states.get(pending.name)).toBe("pending");
    expect(states.get(rejected.name)).toBe("rejected");
    expect(states.get(reclassified.name)).toBe("reclassified");
    expect(states.get(mismatch.name)).toBe("content_mismatch");
    expect(states.get(draft.name)).toBe("draft");
    expect(states.get(uncertain.name)).toBe("uncertain");
    expect(states.get("salon_booking_rescheduled")).toBe("missing");
    expect(plan.rows.find((row) => row.name === approved.name)?.sendable).toBe(true);
    expect(plan.rows.find((row) => row.name === pending.name)?.sendable).toBe(false);
    expect(plan.summary.total).toBe(plan.rows.length);
    expect(plan.excluded.some((row) => row.name.includes("payment"))).toBe(true);
  });
});

describe("catalog submission", () => {
  it("submits an exact UTILITY payload with examples, persists PENDING, and is idempotent", async () => {
    const catalogEntry = entry("salon_booking_confirmed");
    const draft = catalogEntryToDraft(catalogEntry);
    await repo.createDraft({
      ...draft,
      bodyText:
        "Hello {{1}}, your {{2}} appointment at {{3}} is confirmed for {{4}} at {{5}}. Reference {{6}}.",
      notifyKind: catalogEntry.kinds[0],
      source: "LOCAL",
      actorId: "earlier-catalog-run",
      description: catalogEntry.purpose,
      purpose: catalogEntry.appliesTo.join(","),
    });
    createMessageTemplateMock.mockResolvedValue({
      ok: true,
      data: { id: "meta-salon-1", status: "PENDING", category: "UTILITY" },
    });

    const first = await submitCatalogTemplates({
      names: [catalogEntry.name],
      actorId: "super-admin-test",
      pauseMs: 0,
    });
    expect(first.results).toEqual([
      expect.objectContaining({
        name: catalogEntry.name,
        language: "en_US",
        outcome: "submitted",
        metaTemplateId: "meta-salon-1",
        metaStatus: "PENDING",
      }),
    ]);
    expect(createMessageTemplateMock).toHaveBeenCalledTimes(1);
    const payload = createMessageTemplateMock.mock.calls[0][0] as Record<string, any>;
    expect(payload).toMatchObject({
      name: catalogEntry.name,
      language: "en_US",
      category: "UTILITY",
      parameter_format: "POSITIONAL",
    });
    const body = payload.components.find((component: any) => component.type === "BODY");
    expect(body.text).toBe(catalogEntry.bodyText);
    expect(body.example.body_text[0]).toEqual([
      "Rahul",
      "Hair Spa",
      "Glow Studio",
      "28 October 2026",
      "10:30 AM",
      "BK7Q2M9X",
    ]);
    expect(payload.components).toContainEqual({ type: "FOOTER", text: catalogEntry.footerText });

    const stored = await repo.getByNameLanguage(catalogEntry.name, catalogEntry.language);
    expect(stored).toMatchObject({
      metaTemplateId: "meta-salon-1",
      metaStatus: "PENDING",
      metaCategory: "UTILITY",
      messagingAccountId: "waba-catalog-test",
      localState: "SUBMITTED",
    });

    const second = await submitCatalogTemplates({
      names: [catalogEntry.name],
      actorId: "super-admin-test",
      pauseMs: 0,
    });
    expect(second.results[0]).toMatchObject({
      outcome: "already_exists",
      metaTemplateId: "meta-salon-1",
      metaStatus: "PENDING",
    });
    expect(createMessageTemplateMock).toHaveBeenCalledTimes(1);
  });

  it("stops subsequent submissions after an authentication error", async () => {
    createMessageTemplateMock.mockResolvedValue({
      ok: false,
      kind: "meta_error",
      code: "190",
      message: "Invalid OAuth access token",
    });

    const result = await submitCatalogTemplates({
      names: ["clinic_booking_confirmed", "clinic_booking_rescheduled"],
      actorId: "super-admin-test",
      pauseMs: 0,
    });
    expect(result.results).toHaveLength(2);
    expect(result.results[0]).toMatchObject({ outcome: "failed", code: "190" });
    expect(result.results[1]).toMatchObject({
      outcome: "stopped",
      detail: expect.stringContaining("Meta error 190"),
    });
    expect(createMessageTemplateMock).toHaveBeenCalledTimes(1);
  });
});

describe("superseding templates", () => {
  it("keeps the old approved template while the reason-aware one is pending, then upgrades", async () => {
    const oldEntry = entry("clinic_doctor_unavailable");
    const newEntry = entry("clinic_doctor_leave_notice");
    const oldRow = (await seed(oldEntry, { status: "APPROVED" }))!;
    const newRow = (await seed(newEntry, { status: "PENDING" }))!;

    // Pending replacement: the old approved template serves the route.
    await activateCatalogRoutes({ actorId: "catalog-test" });
    expect(await repo.getMapping("rescheduleNeeded", "clinic")).toMatchObject({
      templateId: oldRow.id,
      isEnabled: true,
    });

    // Meta approves the replacement: the next activation moves the route.
    await repo.applyMetaState(newRow.id, { metaStatus: "APPROVED" });
    const result = await activateCatalogRoutes({ actorId: "catalog-test" });
    expect(await repo.getMapping("rescheduleNeeded", "clinic")).toMatchObject({
      templateId: newRow.id,
      isEnabled: true,
    });
    expect(result.changes).toContainEqual(
      expect.objectContaining({
        kind: "rescheduleNeeded",
        templateName: "clinic_doctor_leave_notice",
        action: "remapped",
      }),
    );
  });

  it("never re-enables a route an admin turned off", async () => {
    const oldRow = (await seed(entry("clinic_doctor_unavailable"), { status: "APPROVED" }))!;
    await seed(entry("clinic_doctor_leave_notice"), { status: "APPROVED" });
    await repo.upsertMapping({
      notifyKind: "rescheduleNeeded",
      businessCategory: "clinic",
      templateId: oldRow.id,
      language: "en_US",
      actorId: "admin",
    }); // upsert leaves it disabled

    await activateCatalogRoutes({ actorId: "catalog-test" });
    expect(await repo.getMapping("rescheduleNeeded", "clinic")).toMatchObject({
      templateId: oldRow.id,
      isEnabled: false,
    });
  });
});

describe("catalog activation", () => {
  it("narrows legacy wildcard mappings and activates only exact APPROVED UTILITY templates", async () => {
    const clinic = entry("appointment_booked");
    const salon = entry("salon_booking_confirmed");
    const pendingGym = entry("gym_session_confirmed");
    const marketingCoaching = entry("coaching_session_confirmed");
    const mismatchedRestaurant = entry("restaurant_reservation_confirmed");

    const clinicRow = (await seed(clinic, { status: "APPROVED" }))!;
    const salonRow = (await seed(salon, { status: "APPROVED" }))!;
    await seed(pendingGym, { status: "PENDING" });
    await seed(marketingCoaching, { status: "APPROVED", category: "MARKETING" });
    await seed(mismatchedRestaurant, {
      status: "APPROVED",
      bodyText: `${mismatchedRestaurant.bodyText} Mismatch`,
    });

    await repo.upsertMapping({
      notifyKind: "booked",
      businessCategory: "*",
      templateId: clinicRow.id,
      language: clinic.language,
      actorId: "legacy",
    });
    await repo.setMappingEnabled("booked", true, { version: "v1", actorId: "legacy" }, "*");

    const result = await activateCatalogRoutes({ actorId: "catalog-test" });

    expect(await repo.getMapping("booked", "*")).toBeNull();
    expect(await repo.getMapping("booked", "clinic")).toMatchObject({
      templateId: clinicRow.id,
      businessCategory: "clinic",
      isEnabled: true,
      optInAckAt: expect.any(Date),
    });
    expect(await repo.getMapping("booked", "salon")).toMatchObject({
      templateId: salonRow.id,
      businessCategory: "salon",
      isEnabled: true,
    });
    expect(await repo.getMapping("booked", "gym")).toBeNull();
    expect(await repo.getMapping("booked", "coaching")).toBeNull();
    expect(await repo.getMapping("restaurantBooked", "restaurant")).toBeNull();
    expect(result.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: "narrowed", businessCategory: "clinic" }),
        expect.objectContaining({ action: "mapped", businessCategory: "salon" }),
      ]),
    );
  });
});

describe("catalog draft preparation", () => {
  it("pre-creates local drafts for every catalog template, without calling Meta", async () => {
    const first = await prepareCatalogDrafts();
    expect(createMessageTemplateMock).not.toHaveBeenCalled();
    expect(first.failed).toEqual([]);
    expect(first.created.length).toBeGreaterThan(0);

    const plan = await planCatalog();
    const newRows = plan.rows.filter((r) => r.validationErrors.length === 0);
    expect(newRows.every((r) => r.state === "draft")).toBe(true);
    expect(plan.summary.submittable).toBe(newRows.length);

    // Idempotent: a second pass neither creates nor rewrites anything.
    const second = await prepareCatalogDrafts();
    expect(second).toEqual({ created: [], refreshed: [], failed: [] });
  });

  it("never shadows a template that is already on the WABA", async () => {
    const onMeta = entry("salon_booking_confirmed");
    const seeded = await seed(onMeta, { status: "PENDING" });
    const result = await prepareCatalogDrafts();
    expect(result.created).not.toContain(onMeta.name);
    const row = await repo.getByNameLanguage(onMeta.name, onMeta.language);
    expect(row?.id).toBe(seeded!.id);
    expect(row?.metaStatus).toBe("PENDING");
  });

  it("refreshes a catalog-managed draft whose wording is out of date", async () => {
    const target = entry("booking_confirmed");
    await prepareCatalogDrafts();
    const row = await repo.getByNameLanguage(target.name, target.language);
    await repo.updateDraft(row!.id, {
      ...catalogEntryToDraft(target),
      bodyText: "Old wording {{1}}",
      sampleValues: { "body.1": "x" },
      variableMappings: { "body.1": "name" } as any,
      displayTitle: row!.displayTitle,
      description: target.purpose,
      purpose: target.appliesTo.join(","),
      notifyKind: target.kinds[0] ?? null,
      actorId: "test",
    } as any);
    const result = await prepareCatalogDrafts();
    expect(result.refreshed).toEqual([target.name]);
    const after = await repo.getByNameLanguage(target.name, target.language);
    expect(after?.bodyText).toBe(target.bodyText);
  });
});

describe("catalog auto-refresh", () => {
  it("syncs when never synced, then prepares drafts", async () => {
    const r = await refreshCatalogFromMeta();
    expect(r.sync.status).toBe("synced");
    expect(r.prepared?.created.length).toBeGreaterThan(0);
  });

  it("skips the Meta call while the last sync is fresh, unless forced", async () => {
    await repo.markSyncOk();
    expect((await refreshCatalogFromMeta()).sync.status).toBe("fresh");
    expect((await refreshCatalogFromMeta({ force: true })).sync.status).toBe("synced");
  });

  it("marks templates bound to a previously connected WABA as not usable", async () => {
    const e = entry("appointment_booked");
    const row = await seed(e, { status: "APPROVED" });
    await repo.applyMetaState(row!.id, { messagingAccountId: "waba-old" });
    const plan = await planCatalog();
    expect(plan.rows.find((r) => r.name === e.name)?.state).toBe("other_account");
    expect(plan.account.wabaIdLast4).toBe("test");
  });
});

describe("switching to a new WABA", () => {
  async function seedOnOldWaba(e: CatalogTemplate) {
    const row = await seed(e, { status: "APPROVED" });
    await repo.applyMetaState(row!.id, { messagingAccountId: "waba-old" });
    return row!;
  }

  it("lists every template left on the old WABA as ready to submit, reused ones included", async () => {
    const reused = entry("appointment_booked");
    const catalogOne = entry("salon_booking_confirmed");
    expect(reused.origin).toBe("approved_existing");
    await seedOnOldWaba(reused);
    await seedOnOldWaba(catalogOne);
    const plan = await planCatalog();
    for (const name of [reused.name, catalogOne.name]) {
      expect(plan.rows.find((r) => r.name === name)?.state).toBe("other_account");
    }
    expect(plan.summary.submittable).toBe(
      plan.rows.filter((r) => r.validationErrors.length === 0).length,
    );
  });

  it("re-creates an old-WABA template on the connected WABA, keeping its id and routes", async () => {
    const reused = entry("appointment_booked");
    const old = await seedOnOldWaba(reused);
    await repo.upsertMapping({
      notifyKind: "booked",
      templateId: old.id,
      businessCategory: "clinic",
      language: reused.language,
      actorId: "test",
    });
    createMessageTemplateMock.mockResolvedValue({
      ok: true,
      data: { id: "new-meta-1", status: "PENDING", category: "UTILITY" },
    });

    const { results } = await submitCatalogTemplates({
      names: [reused.name],
      actorId: "test",
      pauseMs: 0,
    });
    expect(results).toEqual([
      expect.objectContaining({
        name: reused.name,
        outcome: "submitted",
        metaTemplateId: "new-meta-1",
      }),
    ]);
    expect(createMessageTemplateMock).toHaveBeenCalledTimes(1);
    const after = await repo.getById(old.id);
    expect(after).toMatchObject({
      metaTemplateId: "new-meta-1",
      messagingAccountId: "waba-catalog-test",
      metaStatus: "PENDING",
    });
    const mappings = await repo.listMappings();
    expect(mappings.find((m) => m.notifyKind === "booked")?.templateId).toBe(old.id);
    expect((await planCatalog()).rows.find((r) => r.name === reused.name)?.state).toBe("pending");
  });

  it("never re-creates a template that is already on the connected WABA", async () => {
    const e = entry("appointment_booked");
    await seed(e, { status: "APPROVED" });
    const { results } = await submitCatalogTemplates({
      names: [e.name],
      actorId: "test",
      pauseMs: 0,
    });
    expect(results[0].outcome).toBe("already_exists");
    expect(createMessageTemplateMock).not.toHaveBeenCalled();
  });
});
