// ─────────────────────────────────────────────────────────────────────────────
// notify-template-catalog.ts  (server-only)
//
// Reconciles the BookMyTime template catalog (notify-catalog.ts) with the
// templates that actually exist on the connected WABA, submits missing ones,
// and activates event routes for templates Meta has approved.
//
//   planCatalog()             catalog vs synced Meta state, per entry + route
//   submitCatalogTemplates()  creates a local draft from the catalog entry and
//                             submits it through waSubmitTemplate (atomic claim,
//                             UNCERTAIN on ambiguous transport errors — never a
//                             blind resubmit). A name already on the
//                             connected WABA is never recreated, overwritten or
//                             deleted. A row left from a previously connected
//                             WABA is released and created on the new one.
//   prepareCatalogDrafts()    pre-creates a catalog-managed local draft for
//                             every new catalog template not yet on the WABA,
//                             so it is ready to submit. Never calls Meta.
//   refreshCatalogFromMeta()  syncs from the connected WABA when the last sync
//                             is stale (or on demand), then prepares drafts.
//   activateCatalogRoutes()   maps every APPROVED + UTILITY catalog template
//                             whose approved wording still matches the catalog to
//                             its (category, event) route, and narrows legacy
//                             '*' mappings of industry-specific templates.
//
// Meta decides approval and category; nothing here fabricates a status.
// ─────────────────────────────────────────────────────────────────────────────
import {
  BUSINESS_CATEGORIES,
  buildTemplateCatalog,
  catalogEntryToDraft,
  EXCLUDED_CANDIDATES,
  type BusinessCategory,
  type CatalogTemplate,
} from "./notify-catalog";
import { normalizeStatus, validateDraft } from "./wa-template-model";
import { getTemplateRepo, type NotifyMappingRow, type TemplateRow } from "./wa-template-repo";
import type { AptNotifyKind } from "./appointment-notify";

export const AUTO_ACTIVATION_ACTOR = "system:catalog-auto-activation";

export type CatalogState =
  | "approved"
  | "pending"
  | "rejected"
  | "paused"
  | "disabled"
  | "reclassified"
  | "content_mismatch"
  | "other_account"
  | "draft"
  | "uncertain"
  | "missing"
  | "unknown";

export interface CatalogRouteState {
  businessCategory: BusinessCategory;
  kind: AptNotifyKind;
  /** The mapping currently routing this (category, kind), if any. */
  mappedTemplateName: string | null;
  mappedLanguage: string | null;
  mappingCategory: string | null;
  enabled: boolean;
  /** True when the route currently points at this catalog template. */
  usesCatalogTemplate: boolean;
}

export interface CatalogPlanRow {
  name: string;
  language: string;
  origin: CatalogTemplate["origin"];
  appliesTo: readonly BusinessCategory[];
  kinds: readonly AptNotifyKind[];
  purpose: string;
  bodyText: string;
  footerText: string | null;
  variables: Array<{ key: string; field: string; sample: string }>;
  state: CatalogState;
  sendable: boolean;
  metaTemplateId: string | null;
  metaStatus: string | null;
  metaCategory: string | null;
  rejectionDetail: string | null;
  lastSyncedAt: string | null;
  localTemplateId: string | null;
  validationErrors: string[];
  routes: CatalogRouteState[];
}

export interface CatalogPlan {
  rows: CatalogPlanRow[];
  excluded: ReadonlyArray<{ name: string; reason: string }>;
  summary: Record<CatalogState, number> & { total: number; submittable: number };
  /** The WABA the plan is evaluated against (null when not configured). */
  account: { configured: boolean; wabaIdLast4: string | null; lastSyncOkAt: string | null };
}

export function currentCatalog(): CatalogTemplate[] {
  return buildTemplateCatalog(process.env.APP_ORIGIN || undefined);
}

function normText(s: string | null | undefined): string {
  return String(s ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/** True when a synced row carries exactly the catalog wording. */
export function contentMatches(entry: CatalogTemplate, row: TemplateRow): boolean {
  return (
    normText(row.bodyText) === normText(entry.bodyText) &&
    normText(row.footerText) === normText(entry.footerText)
  );
}

export function catalogState(
  entry: CatalogTemplate,
  row: TemplateRow | null,
  wabaId?: string | null,
): CatalogState {
  if (!row) return "missing";
  if (!row.metaTemplateId) {
    if (row.opState === "UNCERTAIN") return "uncertain";
    return "draft";
  }
  if (wabaId && !onAccount(row, wabaId)) return "other_account";
  const status = normalizeStatus(row.metaStatus).normalized;
  const category = String(row.metaCategory || "").toUpperCase();
  // Only an imported/synced row has Meta's real components to compare.
  if (row.bodyText && !contentMatches(entry, row)) return "content_mismatch";
  switch (status) {
    case "APPROVED":
      return category === "UTILITY" ? "approved" : "reclassified";
    case "PENDING":
    case "IN_APPEAL":
    case "PENDING_DELETION":
      return "pending";
    case "REJECTED":
      return "rejected";
    case "PAUSED":
      return "paused";
    case "DISABLED":
      return "disabled";
    default:
      return "unknown";
  }
}

/**
 * True when a submitted row belongs to the connected WABA. A row from a
 * previously connected WABA (or never bound to one) cannot be sent from it:
 * the sender refuses it as account_mismatch, so it must be submitted again.
 */
export function onAccount(row: TemplateRow, wabaId: string): boolean {
  return !row.metaTemplateId || row.messagingAccountId === wabaId;
}

/** States a Super Admin can submit to the connected WABA. */
export const SUBMITTABLE_STATES: ReadonlySet<CatalogState> = new Set([
  "missing",
  "draft",
  "other_account",
]);

function iso(d: Date | null | undefined): string | null {
  return d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
}

/** Catalog vs Meta (as last synced) for every entry and route. */
export async function planCatalog(): Promise<CatalogPlan> {
  const repo = getTemplateRepo();
  const catalog = currentCatalog();
  const cfg = await connectedAccount();
  const mappings = await repo.listMappings();
  const rowsById = new Map<string, TemplateRow>();
  const rows: CatalogPlanRow[] = [];

  for (const entry of catalog) {
    const row = await repo.getByNameLanguage(entry.name, entry.language);
    if (row) rowsById.set(row.id, row);
    const state = catalogState(entry, row, cfg.wabaId);
    const validation = validateDraft(catalogEntryToDraft(entry), entry.kinds[0] ?? null);
    const routes: CatalogRouteState[] = [];
    for (const businessCategory of entry.appliesTo) {
      for (const kind of entry.kinds) {
        const mapping =
          mappings.find((m) => m.notifyKind === kind && m.businessCategory === businessCategory) ??
          mappings.find((m) => m.notifyKind === kind && m.businessCategory === "*") ??
          null;
        let mapped: TemplateRow | null = null;
        if (mapping) {
          mapped = rowsById.get(mapping.templateId) ?? (await repo.getById(mapping.templateId));
          if (mapped) rowsById.set(mapped.id, mapped);
        }
        routes.push({
          businessCategory,
          kind,
          mappedTemplateName: mapped?.name ?? null,
          mappedLanguage: mapped?.language ?? null,
          mappingCategory: mapping?.businessCategory ?? null,
          enabled: !!mapping?.isEnabled,
          usesCatalogTemplate: !!row && !!mapping && mapping.templateId === row.id,
        });
      }
    }
    rows.push({
      name: entry.name,
      language: entry.language,
      origin: entry.origin,
      appliesTo: entry.appliesTo,
      kinds: entry.kinds,
      purpose: entry.purpose,
      bodyText: entry.bodyText,
      footerText: entry.footerText,
      variables: Object.entries(entry.variableMappings).map(([key, field]) => ({
        key,
        field,
        sample: entry.sampleValues[key] ?? "",
      })),
      state,
      sendable: state === "approved",
      metaTemplateId: row?.metaTemplateId ?? null,
      metaStatus: row?.metaStatus ?? null,
      metaCategory: row?.metaCategory ?? null,
      rejectionDetail: row?.rejectionDetail ?? row?.rejectionReason ?? null,
      lastSyncedAt: iso(row?.lastSyncedAt),
      localTemplateId: row?.id ?? null,
      validationErrors: validation.errors,
      routes,
    });
  }

  const summary = {
    total: rows.length,
    submittable: rows.filter(
      (r) => SUBMITTABLE_STATES.has(r.state) && r.validationErrors.length === 0,
    ).length,
  } as CatalogPlan["summary"];
  for (const s of [
    "approved",
    "pending",
    "rejected",
    "paused",
    "disabled",
    "reclassified",
    "content_mismatch",
    "other_account",
    "draft",
    "uncertain",
    "missing",
    "unknown",
  ] as CatalogState[]) {
    summary[s] = rows.filter((r) => r.state === s).length;
  }
  let lastSyncOkAt: string | null = null;
  try {
    lastSyncOkAt = iso((await repo.dashboard()).lastSyncOkAt);
  } catch {
    lastSyncOkAt = null;
  }
  return {
    rows,
    excluded: EXCLUDED_CANDIDATES,
    summary,
    account: {
      configured: cfg.configured,
      wabaIdLast4: cfg.wabaId ? cfg.wabaId.slice(-4) : null,
      lastSyncOkAt,
    },
  };
}

/** The connected WABA, as far as the saved credentials say. Never throws. */
async function connectedAccount(): Promise<{ configured: boolean; wabaId: string | null }> {
  try {
    const { resolveCloudConfig } = await import("./whatsapp-cloud");
    const cfg = await resolveCloudConfig();
    const wabaId = cfg?.wabaId ? String(cfg.wabaId) : null;
    return { configured: !!wabaId && !!cfg?.accessToken, wabaId };
  } catch {
    return { configured: false, wabaId: null };
  }
}

/** The local draft payload a catalog entry is created and refreshed from. */
function catalogDraftPayload(entry: CatalogTemplate) {
  return {
    name: entry.name,
    language: entry.language,
    parameterFormat: "POSITIONAL" as const,
    headerType: entry.headerType ?? "NONE",
    headerText: null,
    bodyText: entry.bodyText,
    footerText: entry.footerText,
    buttons: entry.buttons,
    sampleValues: entry.sampleValues,
    variableMappings: entry.variableMappings,
    displayTitle: entry.name.replace(/_/g, " "),
    description: entry.purpose,
    purpose: entry.appliesTo.join(","),
    notifyKind: entry.kinds[0] ?? null,
  };
}

/**
 * True for an unsubmitted row this catalog created itself, so it may be
 * refreshed. An operator-authored row that shares the name is never touched.
 */
function isCatalogManaged(entry: CatalogTemplate, row: TemplateRow): boolean {
  return (
    row.source !== "META" &&
    row.description === entry.purpose &&
    row.purpose === entry.appliesTo.join(",")
  );
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});
}

export const CATALOG_PREP_ACTOR = "system:catalog-prepare";

export interface PrepareResult {
  created: string[];
  refreshed: string[];
  failed: Array<{ name: string; detail: string }>;
}

/**
 * Pre-creates a local, catalog-managed draft for every catalog template that
 * has no local row yet, and refreshes such drafts when the catalog
 * wording changed. Drafts stay local: nothing is sent to Meta until a Super
 * Admin confirms the submission. Idempotent.
 */
export async function prepareCatalogDrafts(
  input: { actorId?: string | null } = {},
): Promise<PrepareResult> {
  const { waCreateDraft, waUpdateDraft } = await import("./wa-templates");
  const repo = getTemplateRepo();
  const actor = input.actorId ?? CATALOG_PREP_ACTOR;
  const result: PrepareResult = { created: [], refreshed: [], failed: [] };

  for (const entry of currentCatalog()) {
    if (!validateDraft(catalogEntryToDraft(entry), entry.kinds[0] ?? null).ok) continue;
    const payload = catalogDraftPayload(entry);
    const row = await repo.getByNameLanguage(entry.name, entry.language);
    if (!row) {
      const created = await waCreateDraft(payload, actor);
      if (created.ok) result.created.push(entry.name);
      else
        result.failed.push({
          name: entry.name,
          detail: [created.error, ...(created.fieldErrors ?? [])].join(" "),
        });
      continue;
    }
    if (row.metaTemplateId || row.opState === "UNCERTAIN" || !isCatalogManaged(entry, row)) {
      continue;
    }
    const upToDate =
      contentMatches(entry, row) &&
      sameJson(row.sampleValues, entry.sampleValues) &&
      sameJson(row.variableMappings, entry.variableMappings);
    if (upToDate) continue;
    const refreshed = await waUpdateDraft({ ...payload, id: row.id }, actor);
    if (refreshed.ok) result.refreshed.push(entry.name);
    else
      result.failed.push({
        name: entry.name,
        detail: [refreshed.error, ...(refreshed.fieldErrors ?? [])].join(" "),
      });
  }
  return result;
}

/** How old the last successful sync may be before the catalog view re-syncs. */
export const CATALOG_SYNC_MAX_AGE_MS = 10 * 60_000;

export interface CatalogRefresh {
  sync: {
    status: "synced" | "fresh" | "busy" | "failed" | "not_configured";
    scanned?: number;
    created?: number;
    updated?: number;
    error?: string;
  };
  prepared: PrepareResult | null;
}

/**
 * Brings the catalog in line with the connected WABA: runs a full template
 * sync when forced, when the last good sync is older than maxAgeMs, or when it
 * read a different WABA (or none since this process started), then
 * pre-creates drafts for catalog templates Meta does not have. Drafts are only
 * prepared against a known-fresh view of the WABA, so an existing Meta
 * template is imported by the sync instead of being shadowed by a draft.
 */
export async function refreshCatalogFromMeta(
  input: { force?: boolean; actorId?: string | null; maxAgeMs?: number } = {},
): Promise<CatalogRefresh> {
  const account = await connectedAccount();
  if (!account.configured) return { sync: { status: "not_configured" }, prepared: null };

  const repo = getTemplateRepo();
  let sync: CatalogRefresh["sync"];
  let lastOk: Date | null = null;
  try {
    lastOk = (await repo.dashboard()).lastSyncOkAt;
  } catch {
    lastOk = null;
  }
  const { lastFullSyncAccount, runFullSync } = await import("./wa-template-sync");
  const maxAge = input.maxAgeMs ?? CATALOG_SYNC_MAX_AGE_MS;
  // Fresh only for the account now connected: a recent sync of a previous
  // WABA says nothing about the new one.
  const fresh =
    !!lastOk && Date.now() - lastOk.getTime() < maxAge && lastFullSyncAccount() === account.wabaId;
  if (fresh && !input.force) {
    sync = { status: "fresh" };
  } else {
    const r = await runFullSync("auto");
    if (r.ok) {
      sync = { status: "synced", scanned: r.scanned, created: r.created, updated: r.updated };
      try {
        const { invalidateMappingCache } = await import("./wa-template-notify");
        invalidateMappingCache();
      } catch {
        /* cache refresh is best-effort */
      }
    } else if (!r.runId && r.error === "A sync is already running.") {
      sync = { status: "busy", error: r.error };
    } else {
      sync = { status: "failed", error: r.error || "Sync failed" };
    }
  }

  const prepared =
    sync.status === "synced" || sync.status === "fresh"
      ? await prepareCatalogDrafts({ actorId: input.actorId })
      : null;
  return { sync, prepared };
}

export interface SubmitOutcome {
  name: string;
  language: string;
  outcome:
    | "submitted"
    | "already_exists"
    | "invalid"
    | "failed"
    | "uncertain"
    | "skipped_not_new"
    | "stopped";
  metaTemplateId?: string;
  metaStatus?: string;
  detail?: string;
  code?: string;
}

/** Meta error codes that make every further submission pointless right now. */
const STOP_CODES = new Set(["0", "3", "4", "10", "190", "200", "80007", "368", "131031"]);

/**
 * Submits missing catalog templates to Meta for review. Idempotent: a name
 * that already exists locally (synced from Meta or previously submitted) is
 * never re-created. Sequential, with a short pause between requests.
 */
export async function submitCatalogTemplates(input: {
  names?: string[] | null;
  actorId: string | null;
  pauseMs?: number;
}): Promise<{ results: SubmitOutcome[] }> {
  const { rowToDraft, waCreateDraft, waSubmitTemplate, waUpdateDraft } =
    await import("./wa-templates");
  const repo = getTemplateRepo();
  const { wabaId } = await connectedAccount();
  const wanted = input.names && input.names.length > 0 ? new Set(input.names) : null;
  const results: SubmitOutcome[] = [];
  let stopped: string | null = null;

  for (const entry of currentCatalog()) {
    if (wanted && !wanted.has(entry.name)) continue;
    const base = { name: entry.name, language: entry.language };
    if (stopped) {
      results.push({ ...base, outcome: "stopped", detail: stopped });
      continue;
    }
    const validation = validateDraft(catalogEntryToDraft(entry), entry.kinds[0] ?? null);
    if (!validation.ok) {
      results.push({ ...base, outcome: "invalid", detail: validation.errors.join(" ") });
      continue;
    }
    const draftPayload = catalogDraftPayload(entry);
    let row = await repo.getByNameLanguage(entry.name, entry.language);
    let released = false;
    if (row && wabaId && !onAccount(row, wabaId)) {
      // Left from a previously connected WABA: keep its old state in the
      // revision history, then turn it back into a draft for the new WABA. The
      // template on the old WABA itself is not touched.
      const previous = {
        messagingAccountId: row.messagingAccountId,
        metaTemplateId: row.metaTemplateId,
        metaStatus: row.metaStatus,
      };
      await repo.addRevision(row.id, rowToDraft(row), null, row.metaStatus, input.actorId);
      if (!(await repo.releaseFromAccount(row.id, wabaId))) {
        results.push({
          ...base,
          outcome: "failed",
          detail: "Another operation on this template is in progress. Try again shortly.",
        });
        continue;
      }
      await repo.addActivity(row.id, "RELEASED_FROM_ACCOUNT", { from: previous }, input.actorId);
      const refreshed = await waUpdateDraft({ ...draftPayload, id: row.id }, input.actorId);
      if (!refreshed.ok) {
        results.push({
          ...base,
          outcome: "failed",
          detail: [refreshed.error, ...(refreshed.fieldErrors ?? [])].join(" "),
        });
        continue;
      }
      row = await repo.getById(row.id);
      released = true;
    }
    if (row?.metaTemplateId) {
      results.push({
        ...base,
        outcome: "already_exists",
        metaTemplateId: row.metaTemplateId,
        metaStatus: row.metaStatus ?? undefined,
      });
      continue;
    }
    if (row?.opState === "UNCERTAIN") {
      results.push({
        ...base,
        outcome: "uncertain",
        detail:
          'An earlier submission result is unknown. Use "Check with Meta" (or Sync) before retrying.',
      });
      continue;
    }
    if (released) {
      // Already refreshed from the catalog above.
    } else if (row) {
      // A catalog submission that Meta rejected remains a LOCAL draft. Refresh
      // only drafts provably created by this catalog before retrying, so a
      // later compliant catalog correction is used without overwriting an
      // operator-authored row that happens to share the reserved name.
      if (!isCatalogManaged(entry, row)) {
        results.push({
          ...base,
          outcome: "failed",
          detail:
            "An existing unsubmitted draft with this name is not catalog-managed. Review it manually before submission.",
        });
        continue;
      }
      const refreshed = await waUpdateDraft({ ...draftPayload, id: row.id }, input.actorId);
      if (!refreshed.ok) {
        results.push({
          ...base,
          outcome: "failed",
          detail: [refreshed.error, ...(refreshed.fieldErrors ?? [])].join(" "),
        });
        continue;
      }
      row = await repo.getById(row.id);
    } else {
      const created = await waCreateDraft(draftPayload, input.actorId);
      if (!created.ok) {
        results.push({
          ...base,
          outcome: "failed",
          detail: [created.error, ...(created.fieldErrors ?? [])].join(" "),
        });
        continue;
      }
      row = await repo.getById(created.id);
    }
    if (!row) {
      results.push({ ...base, outcome: "failed", detail: "Draft could not be reloaded." });
      continue;
    }
    const submitted = await waSubmitTemplate(row.id, input.actorId);
    if (submitted.ok) {
      results.push({
        ...base,
        outcome: "submitted",
        metaTemplateId: submitted.metaTemplateId,
        metaStatus: submitted.metaStatus,
      });
    } else {
      const uncertain = submitted.category === "transient";
      results.push({
        ...base,
        outcome: uncertain ? "uncertain" : "failed",
        detail: submitted.error,
        code: submitted.code,
      });
      if (submitted.code && STOP_CODES.has(submitted.code)) {
        stopped = `Stopped after Meta error ${submitted.code}: ${submitted.error}`;
      }
    }
    if (input.pauseMs !== 0) {
      await new Promise((r) => setTimeout(r, input.pauseMs ?? 400));
    }
  }

  try {
    const { getNotifyRepo } = await import("./notify-repo");
    await getNotifyRepo().addAudit({
      action: "catalog_submission",
      actor: input.actorId,
      detail: {
        submitted: results.filter((r) => r.outcome === "submitted").map((r) => r.name),
        failed: results
          .filter((r) => r.outcome === "failed" || r.outcome === "invalid")
          .map((r) => r.name),
      },
      atMs: Date.now(),
    });
  } catch {
    /* audit is best-effort */
  }
  return { results };
}

export interface ActivationChange {
  businessCategory: string;
  kind: string;
  templateName: string;
  action: "mapped" | "remapped" | "narrowed" | "skipped";
  detail?: string;
}

function sendable(row: TemplateRow | null | undefined): boolean {
  return (
    !!row &&
    normalizeStatus(row.metaStatus).normalized === "APPROVED" &&
    String(row.metaCategory || "").toUpperCase() === "UTILITY"
  );
}

/**
 * Activates catalog routes for approved templates and narrows '*' mappings of
 * industry-specific templates to the categories they are worded for. An
 * admin's explicit choice (a different sendable template, or a disabled
 * mapping) is never overridden.
 */
export async function activateCatalogRoutes(input: {
  actorId?: string | null;
}): Promise<{ changes: ActivationChange[] }> {
  const { waAssignMapping, waSetMappingEnabled, waRemoveMapping } = await import("./wa-templates");
  const actor = input.actorId ?? AUTO_ACTIVATION_ACTOR;
  const repo = getTemplateRepo();
  const changes: ActivationChange[] = [];
  const catalog = currentCatalog();

  // 1. Narrow legacy '*' mappings that point at an industry-specific catalog template.
  let mappings: NotifyMappingRow[] = await repo.listMappings();
  for (const m of mappings.filter((x) => x.businessCategory === "*")) {
    const row = await repo.getById(m.templateId);
    if (!row) continue;
    const entry = catalog.find((e) => e.name === row.name && e.language === row.language);
    if (!entry || entry.appliesTo.length === BUSINESS_CATEGORIES.length) continue;
    let ok = true;
    for (const category of entry.appliesTo) {
      const existing = mappings.find(
        (x) => x.notifyKind === m.notifyKind && x.businessCategory === category,
      );
      if (existing) continue;
      const assigned = await waAssignMapping(
        { notifyKind: m.notifyKind, templateId: m.templateId, businessCategory: category },
        actor,
      );
      if (!assigned.ok) {
        ok = false;
        changes.push({
          businessCategory: category,
          kind: m.notifyKind,
          templateName: row.name,
          action: "skipped",
          detail: assigned.error,
        });
        continue;
      }
      if (m.isEnabled && m.optInAckAt) {
        await waSetMappingEnabled(
          { notifyKind: m.notifyKind, enabled: true, optInAck: true, businessCategory: category },
          actor,
        );
      }
      changes.push({
        businessCategory: category,
        kind: m.notifyKind,
        templateName: row.name,
        action: "narrowed",
      });
    }
    if (ok) await waRemoveMapping({ notifyKind: m.notifyKind, businessCategory: "*" }, actor);
  }

  // 2. Map approved catalog templates to their routes. Superseded templates are
  // processed first, so a route has a working template right away and is then
  // upgraded in the same pass once its replacement is approved.
  mappings = await repo.listMappings();
  const replaced = new Set(catalog.map((e) => e.supersedes).filter(Boolean));
  const ordered = [
    ...catalog.filter((e) => replaced.has(e.name)),
    ...catalog.filter((e) => !replaced.has(e.name)),
  ];
  for (const entry of ordered) {
    mappings = await repo.listMappings();
    const row = await repo.getByNameLanguage(entry.name, entry.language);
    if (!row || !sendable(row) || !contentMatches(entry, row)) continue;
    for (const category of entry.appliesTo) {
      for (const kind of entry.kinds) {
        const existing = mappings.find(
          (x) => x.notifyKind === kind && x.businessCategory === category,
        );
        if (existing) {
          if (existing.templateId === row.id) continue;
          const current = await repo.getById(existing.templateId);
          // Upgrade a route still served by the template this entry replaces,
          // as long as an admin has not disabled it. Any other working
          // template is an admin's choice and is left alone.
          const upgrading =
            !!entry.supersedes && current?.name === entry.supersedes && existing.isEnabled;
          if (sendable(current) && !upgrading) continue;
          const reassigned = await waAssignMapping(
            { notifyKind: kind, templateId: row.id, businessCategory: category },
            actor,
          );
          if (reassigned.ok) {
            await waSetMappingEnabled(
              { notifyKind: kind, enabled: true, optInAck: true, businessCategory: category },
              actor,
            );
            changes.push({
              businessCategory: category,
              kind,
              templateName: row.name,
              action: "remapped",
              detail: `replaced ${current?.name ?? "missing template"}`,
            });
          }
          continue;
        }
        const assigned = await waAssignMapping(
          { notifyKind: kind, templateId: row.id, businessCategory: category },
          actor,
        );
        if (!assigned.ok) {
          changes.push({
            businessCategory: category,
            kind,
            templateName: row.name,
            action: "skipped",
            detail: assigned.error,
          });
          continue;
        }
        const enabled = await waSetMappingEnabled(
          { notifyKind: kind, enabled: true, optInAck: true, businessCategory: category },
          actor,
        );
        changes.push({
          businessCategory: category,
          kind,
          templateName: row.name,
          action: enabled.ok ? "mapped" : "skipped",
          detail: enabled.ok ? undefined : enabled.error,
        });
      }
    }
  }
  return { changes };
}
