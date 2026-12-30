// Catalog integrity: every template is a valid, Meta-compliant UTILITY draft;
// the four approved WABA templates are reused verbatim (exact languages and
// variable order); every applicable (category, event) has a route; wording is
// non-promotional and healthcare templates carry no clinical detail.
import { describe, expect, it } from "vitest";
import {
  BUSINESS_CATEGORIES,
  businessCategoryFromProfession,
  buildTemplateCatalog,
  CATALOG_FOOTER,
  catalogEntryToDraft,
  catalogRouteFor,
  catalogRoutes,
  CATEGORY_KINDS,
  EXCLUDED_CANDIDATES,
  TEMPLATE_CATALOG,
} from "./notify-catalog";
import { PUBLISHED_TEMPLATE_SPECS } from "./wa-template-presets";
import { absenceReasonText, MAX_CUSTOM_REASON } from "./doctor-absence";
import { buildCreatePayload, collectPlaceholderKeys, validateDraft } from "./wa-template-model";

describe("business categories", () => {
  it.each([
    ["Healthcare and medical", "clinic"],
    ["Beauty and wellness", "salon"],
    ["Fitness Gym etc", "gym"],
    ["Education institutions", "coaching"],
    ["Restaurant and dining", "restaurant"],
    ["Professional services like law, consultant, real estate, CA", "professional"],
    [null, "clinic"],
    ["Something new", "clinic"],
  ])("maps profession %s → %s", (profession, category) => {
    expect(businessCategoryFromProfession(profession as any)).toBe(category);
  });
});

describe("template catalog", () => {
  it("has unique name + language pairs and valid Meta template names", () => {
    const keys = TEMPLATE_CATALOG.map((t) => `${t.name}|${t.language}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of TEMPLATE_CATALOG) expect(t.name).toMatch(/^[a-z0-9_]{1,128}$/);
  });

  it.each(TEMPLATE_CATALOG.map((t) => [t.name, t]))(
    "%s validates as a UTILITY draft for each event it serves",
    (_name, t) => {
      const draft = catalogEntryToDraft(t);
      for (const kind of t.kinds) {
        const result = validateDraft(draft, kind);
        expect(result.errors).toEqual([]);
      }
      const payload = buildCreatePayload(draft, {
        documentHeaderHandle: draft.headerType === "DOCUMENT" ? "4::sample-handle" : null,
      });
      expect(payload.category).toBe("UTILITY");
      if (draft.headerType === "DOCUMENT") {
        const header = payload.components.find((c) => c.type === "HEADER")!;
        expect(header).toMatchObject({
          format: "DOCUMENT",
          example: { header_handle: ["4::sample-handle"] },
        });
      }
      expect(payload.parameter_format).toBe("POSITIONAL");
      const body = payload.components.find((c) => c.type === "BODY")!;
      const keys = collectPlaceholderKeys(draft).filter((k) => k.startsWith("body."));
      expect(body.example?.body_text?.[0]).toHaveLength(keys.length);
      expect(body.example!.body_text![0].every((v) => v.trim() !== "")).toBe(true);
    },
  );

  it("reuses the four approved templates verbatim with their exact languages", () => {
    const existing = TEMPLATE_CATALOG.filter((t) => t.origin === "approved_existing");
    expect(existing.map((t) => [t.name, t.language])).toEqual([
      ["appointment_booked", "en_US"],
      ["appointment_cancelled", "en_US"],
      ["appointment_completed", "en"],
      ["appointment_reminder_day_before", "en"],
    ]);
    for (const t of existing) {
      const spec = PUBLISHED_TEMPLATE_SPECS.find((s) => s.name === t.name)!;
      expect(t.language).toBe(spec.language);
      expect(t.bodyText).toBe(spec.bodyText);
      expect(t.footerText).toBe(spec.footerText);
      expect(t.variableMappings).toEqual(spec.variableMappings);
      // Clinic wording ("at the clinic", "consultation") stays clinic-only.
      expect(t.appliesTo).toEqual(["clinic"]);
    }
  });

  it("routes every applicable event of every category to a template", () => {
    for (const category of BUSINESS_CATEGORIES) {
      for (const kind of CATEGORY_KINDS[category]) {
        expect(catalogRouteFor(category, kind), `${category}/${kind}`).not.toBeNull();
      }
    }
    // One route per (category, kind).
    const keys = catalogRoutes().map((r) => `${r.businessCategory}|${r.kind}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("routes the doctor-absence notice to the reason-aware template", () => {
    expect(catalogRouteFor("clinic", "rescheduleNeeded")?.templateName).toBe(
      "clinic_doctor_leave_notice",
    );
    const notice = TEMPLATE_CATALOG.find((t) => t.name === "clinic_doctor_leave_notice")!;
    expect(notice.supersedes).toBe("clinic_doctor_unavailable");
    expect(Object.values(notice.variableMappings)).toContain("absenceReason");
    // The approved template it replaces stays in the catalog as the fallback.
    expect(TEMPLATE_CATALOG.some((t) => t.name === "clinic_doctor_unavailable")).toBe(true);
  });

  it.each([
    ["Medical Emergency", "", "a medical emergency"],
    ["Family Emergency", "", "a family emergency"],
    ["Unknown", "", "an unforeseen emergency"],
    ["Medical Emergency", "An urgent hospital procedure", "an urgent hospital procedure"],
    ["Medical Emergency", "ICU duty", "ICU duty"],
    ["Medical Emergency", "  line\none {{1}} *bold*  ", "line one 1 bold"],
  ])("absence reason %j / custom %j → %j", (reason, custom, expected) => {
    expect(absenceReasonText({ reason, customReason: custom })).toBe(expected);
  });

  it("caps a custom absence reason to the template-safe length", () => {
    expect(absenceReasonText({ customReason: "x".repeat(200) })).toHaveLength(MAX_CUSTOM_REASON);
  });

  it("uses the existing approved templates for the clinic events they cover", () => {
    expect(catalogRouteFor("clinic", "booked")?.templateName).toBe("appointment_booked");
    expect(catalogRouteFor("clinic", "cancelled")?.templateName).toBe("appointment_cancelled");
    expect(catalogRouteFor("clinic", "completed")?.templateName).toBe("appointment_completed");
    expect(catalogRouteFor("clinic", "reminderDayBefore")?.templateName).toBe(
      "appointment_reminder_day_before",
    );
    expect(catalogRouteFor("salon", "completed")?.templateName).toBe("salon_service_completed");
    expect(catalogRouteFor("clinic", "prescriptionIssued")?.templateName).toBe(
      "clinic_visit_thanks",
    );
    // v2 names the table and replaces v1 once Meta approves it.
    const booked = catalogRouteFor("restaurant", "restaurantBooked");
    expect(booked?.templateName).toBe("restaurant_reservation_confirmed_v2");
    expect(
      TEMPLATE_CATALOG.find((t) => t.name === "restaurant_reservation_confirmed_v2")?.supersedes,
    ).toBe("restaurant_reservation_confirmed");
    expect(catalogRouteFor("restaurant", "reminderDayBefore")?.templateName).toBe(
      "restaurant_reservation_reminder_v2",
    );
  });

  it("attaches the prescription and points the button at the review page", () => {
    const visit = TEMPLATE_CATALOG.find((t) => t.name === "clinic_visit_thanks");
    expect(visit?.supersedes).toBe("clinic_prescription_issued");
    expect(visit?.headerType).toBe("DOCUMENT");
    expect(visit?.buttons[0]).toMatchObject({
      type: "URL",
      text: "Review and social links",
      url: "https://bookmytime.tech/review/{{1}}",
    });
    expect(visit?.variableMappings["button.0.1"]).toBe("reviewToken");
    expect(visit && validateDraft(catalogEntryToDraft(visit), "prescriptionIssued").ok).toBe(true);
  });

  it("keeps new templates transactional: no promotional wording", () => {
    const promo =
      /\b(offer|discount|sale|coupon|promo|deal|% ?off|free|limited time|buy|subscribe now|upgrade)\b/i;
    for (const t of TEMPLATE_CATALOG.filter((x) => x.origin === "catalog_new")) {
      expect(t.bodyText, t.name).not.toMatch(promo);
    }
  });

  it("carries no clinical detail in new healthcare templates", () => {
    const clinical = /diagnos|prescri|treatment|test result|report|medicine|symptom/i;
    // The prescription message names the attached document, but its text
    // still carries no diagnosis, treatment, result or symptom.
    const prescriptionClinical = /diagnos|treatment|test result|report|symptom/i;
    const prescriptionTemplates = new Set([
      "clinic_prescription_issued",
      "clinic_visit_thanks",
    ]);
    for (const t of TEMPLATE_CATALOG.filter(
      (x) => x.appliesTo.includes("clinic") && x.origin === "catalog_new",
    )) {
      const rule = prescriptionTemplates.has(t.name) ? prescriptionClinical : clinical;
      expect(t.bodyText, t.name).not.toMatch(rule);
    }
  });

  it("gives new templates an opt-out footer within Meta's 60-character limit", () => {
    expect(CATALOG_FOOTER.length).toBeLessThanOrEqual(60);
    for (const t of TEMPLATE_CATALOG.filter((x) => x.origin === "catalog_new")) {
      expect(t.footerText).toBe(CATALOG_FOOTER);
    }
  });

  it("builds the video join button from the configured public origin", () => {
    const catalog = buildTemplateCatalog("https://example.test/");
    const video = catalog.find((t) => t.name === "clinic_video_consultation_link")!;
    expect(video.buttons[0]).toMatchObject({
      type: "URL",
      url: "https://example.test/consult/{{1}}",
    });
    expect(video.sampleValues["button.0.1"]).toMatch(/^https:\/\/example\.test\/consult\//);
  });

  it("documents why workflow-less candidates are not submitted", () => {
    const names = EXCLUDED_CANDIDATES.map((x) => x.name).join(" ");
    expect(names).toContain("gym_membership_payment_received");
    expect(names).toContain("payment_received");
    expect(TEMPLATE_CATALOG.some((t) => t.name === "restaurant_table_ready")).toBe(true);
    for (const x of EXCLUDED_CANDIDATES) {
      expect(TEMPLATE_CATALOG.some((t) => t.name === x.name)).toBe(false);
    }
  });
});
