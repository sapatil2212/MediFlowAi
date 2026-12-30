/**
 * reviews.server.ts — SERVER ONLY. Data access for the Reviews module.
 *
 * `ReviewsRepo` is a tenant-scoped client: it is built with one tenantId and
 * every statement it runs carries `tenantId = ?`. The dashboard only ever uses
 * it with the session's tenant. `resolvePublicToken` is the one unscoped read:
 * it maps a public token to its own row, and the caller then builds a
 * ReviewsRepo for that row's tenant for every write.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { execute, query, queryOne } from "./db";
import {
  PAGE_VIEW_DEDUPE_MS,
  sanitizeServices,
  sanitizeSocialLinks,
  type QrPlacement,
  type ReviewEventType,
  type ReviewLanguage,
  type SocialLink,
} from "./reviews-model";

export function generateReviewToken(): string {
  return randomBytes(18).toString("base64url");
}

/**
 * The public token of the clinic's review page (Google review and social links).
 * Prefers a business that has a Google review link. Null when the clinic has
 * not added one.
 */
export async function reviewPageTokenForTenant(tenantId: string): Promise<string | null> {
  const row = await queryOne<any>(
    `SELECT publicToken
       FROM ReviewBusiness
      WHERE tenantId = ? AND deletedAt IS NULL AND status <> 'inactive'
      ORDER BY (googleReviewUrl IS NOT NULL AND googleReviewUrl <> '') DESC, createdAt ASC
      LIMIT 1`,
    [tenantId],
  );
  const token = String(row?.publicToken || "").trim();
  return /^[A-Za-z0-9_-]{16,40}$/.test(token) ? token : null;
}

const parseJson = <T>(v: unknown, fallback: T): T => {
  if (v == null) return fallback;
  if (typeof v === "object") return v as T;
  try {
    return JSON.parse(String(v)) as T;
  } catch {
    return fallback;
  }
};
const iso = (v: unknown) =>
  v instanceof Date ? v.toISOString() : v ? new Date(String(v)).toISOString() : null;

export interface ReviewBusinessRow {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  address: string | null;
  googleReviewUrl: string | null;
  website: string | null;
  phone: string | null;
  logoUrl: string | null;
  services: string[];
  socialLinks: SocialLink[];
  defaultLanguage: ReviewLanguage;
  status: "active" | "inactive";
  publicToken: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ReviewCampaignRow {
  id: string;
  businessId: string;
  name: string;
  description: string | null;
  status: "active" | "paused";
  createdAt: string | null;
}

export interface ReviewQrRow {
  id: string;
  businessId: string;
  campaignId: string | null;
  label: string;
  placement: QrPlacement;
  token: string;
  fgColor: string;
  bgColor: string;
  includeLogo: boolean;
  status: "active" | "inactive";
  createdAt: string | null;
}

function mapBusiness(r: any): ReviewBusinessRow {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    category: r.category ?? null,
    description: r.description ?? null,
    address: r.address ?? null,
    googleReviewUrl: r.googleReviewUrl ?? null,
    website: r.website ?? null,
    phone: r.phone ?? null,
    logoUrl: r.logoUrl ?? null,
    services: sanitizeServices(parseJson(r.services, [])),
    socialLinks: sanitizeSocialLinks(parseJson(r.socialLinks, [])),
    defaultLanguage: (r.defaultLanguage || "en") as ReviewLanguage,
    status: r.status === "inactive" ? "inactive" : "active",
    publicToken: String(r.publicToken),
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt),
  };
}
const mapCampaign = (r: any): ReviewCampaignRow => ({
  id: String(r.id),
  businessId: String(r.businessId),
  name: String(r.name ?? ""),
  description: r.description ?? null,
  status: r.status === "paused" ? "paused" : "active",
  createdAt: iso(r.createdAt),
});
const mapQr = (r: any): ReviewQrRow => ({
  id: String(r.id),
  businessId: String(r.businessId),
  campaignId: r.campaignId ? String(r.campaignId) : null,
  label: String(r.label ?? ""),
  placement: (r.placement || "other") as QrPlacement,
  token: String(r.token),
  fgColor: String(r.fgColor || "#000000"),
  bgColor: String(r.bgColor || "#FFFFFF"),
  includeLogo: Number(r.includeLogo) === 1,
  status: r.status === "inactive" ? "inactive" : "active",
  createdAt: iso(r.createdAt),
});

export interface BusinessInput {
  name: string;
  category: string | null;
  description: string | null;
  address: string | null;
  googleReviewUrl: string | null;
  website: string | null;
  phone: string | null;
  logoUrl: string | null;
  services: string[];
  socialLinks: SocialLink[];
  defaultLanguage: ReviewLanguage;
  status: "active" | "inactive";
}

/** Tenant-scoped data access. Never accepts a tenantId from the browser. */
export class ReviewsRepo {
  constructor(readonly tenantId: string) {
    if (!tenantId) throw new Error("ReviewsRepo needs a tenant");
  }

  // ── Businesses ──
  async listBusinesses(): Promise<ReviewBusinessRow[]> {
    const rows = await query<any>(
      "SELECT * FROM ReviewBusiness WHERE tenantId = ? AND deletedAt IS NULL ORDER BY createdAt DESC",
      [this.tenantId],
    );
    return rows.map(mapBusiness);
  }
  async getBusiness(id: string): Promise<ReviewBusinessRow | null> {
    const r = await queryOne<any>(
      "SELECT * FROM ReviewBusiness WHERE tenantId = ? AND id = ? AND deletedAt IS NULL LIMIT 1",
      [this.tenantId, id],
    );
    return r ? mapBusiness(r) : null;
  }
  async createBusiness(input: BusinessInput): Promise<ReviewBusinessRow> {
    const id = randomUUID();
    await execute(
      `INSERT INTO ReviewBusiness
        (id, tenantId, name, category, description, address, googleReviewUrl, website, phone,
         logoUrl, services, socialLinks, defaultLanguage, status, publicToken)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        this.tenantId,
        input.name,
        input.category,
        input.description,
        input.address,
        input.googleReviewUrl,
        input.website,
        input.phone,
        input.logoUrl,
        JSON.stringify(input.services),
        JSON.stringify(input.socialLinks),
        input.defaultLanguage,
        input.status,
        generateReviewToken(),
      ],
    );
    return (await this.getBusiness(id))!;
  }
  async updateBusiness(id: string, input: BusinessInput): Promise<ReviewBusinessRow | null> {
    const res: any = await execute(
      `UPDATE ReviewBusiness SET name = ?, category = ?, description = ?, address = ?,
         googleReviewUrl = ?, website = ?, phone = ?, logoUrl = ?, services = ?, socialLinks = ?,
         defaultLanguage = ?, status = ?
       WHERE tenantId = ? AND id = ? AND deletedAt IS NULL`,
      [
        input.name,
        input.category,
        input.description,
        input.address,
        input.googleReviewUrl,
        input.website,
        input.phone,
        input.logoUrl,
        JSON.stringify(input.services),
        JSON.stringify(input.socialLinks),
        input.defaultLanguage,
        input.status,
        this.tenantId,
        id,
      ],
    );
    if (!res || Number(res.affectedRows ?? 0) === 0) return null;
    return this.getBusiness(id);
  }
  /** Soft delete; QR codes go inactive and campaigns pause, history is kept. */
  async deleteBusiness(id: string): Promise<boolean> {
    const res: any = await execute(
      "UPDATE ReviewBusiness SET deletedAt = NOW(), status = 'inactive' WHERE tenantId = ? AND id = ? AND deletedAt IS NULL",
      [this.tenantId, id],
    );
    if (!res || Number(res.affectedRows ?? 0) === 0) return false;
    await execute(
      "UPDATE ReviewQRCode SET status = 'inactive' WHERE tenantId = ? AND businessId = ?",
      [this.tenantId, id],
    );
    await execute(
      "UPDATE ReviewCampaign SET status = 'paused' WHERE tenantId = ? AND businessId = ?",
      [this.tenantId, id],
    );
    return true;
  }

  // ── Campaigns ──
  async listCampaigns(businessId?: string | null): Promise<ReviewCampaignRow[]> {
    const rows = await query<any>(
      `SELECT * FROM ReviewCampaign WHERE tenantId = ? AND deletedAt IS NULL
         ${businessId ? "AND businessId = ?" : ""} ORDER BY createdAt DESC`,
      businessId ? [this.tenantId, businessId] : [this.tenantId],
    );
    return rows.map(mapCampaign);
  }
  async getCampaign(id: string): Promise<ReviewCampaignRow | null> {
    const r = await queryOne<any>(
      "SELECT * FROM ReviewCampaign WHERE tenantId = ? AND id = ? AND deletedAt IS NULL LIMIT 1",
      [this.tenantId, id],
    );
    return r ? mapCampaign(r) : null;
  }
  async createCampaign(input: {
    businessId: string;
    name: string;
    description: string | null;
  }): Promise<ReviewCampaignRow> {
    const id = randomUUID();
    await execute(
      "INSERT INTO ReviewCampaign (id, tenantId, businessId, name, description, status) VALUES (?, ?, ?, ?, ?, 'active')",
      [id, this.tenantId, input.businessId, input.name, input.description],
    );
    return (await this.getCampaign(id))!;
  }
  async updateCampaign(
    id: string,
    input: { name: string; description: string | null; status: "active" | "paused" },
  ): Promise<ReviewCampaignRow | null> {
    const res: any = await execute(
      "UPDATE ReviewCampaign SET name = ?, description = ?, status = ? WHERE tenantId = ? AND id = ? AND deletedAt IS NULL",
      [input.name, input.description, input.status, this.tenantId, id],
    );
    if (!res || Number(res.affectedRows ?? 0) === 0) return null;
    return this.getCampaign(id);
  }
  /** Soft delete; its QR codes are soft-deleted too. */
  async deleteCampaign(id: string): Promise<boolean> {
    const res: any = await execute(
      "UPDATE ReviewCampaign SET deletedAt = NOW(), status = 'paused' WHERE tenantId = ? AND id = ? AND deletedAt IS NULL",
      [this.tenantId, id],
    );
    if (!res || Number(res.affectedRows ?? 0) === 0) return false;
    await execute(
      "UPDATE ReviewQRCode SET deletedAt = NOW(), status = 'inactive' WHERE tenantId = ? AND campaignId = ? AND deletedAt IS NULL",
      [this.tenantId, id],
    );
    return true;
  }

  // ── QR codes ──
  async listQrCodes(filter: { businessId?: string | null; campaignId?: string | null } = {}) {
    const where = ["q.tenantId = ?", "q.deletedAt IS NULL"];
    const params: any[] = [this.tenantId];
    if (filter.businessId) {
      where.push("q.businessId = ?");
      params.push(filter.businessId);
    }
    if (filter.campaignId) {
      where.push("q.campaignId = ?");
      params.push(filter.campaignId);
    }
    const rows = await query<any>(
      `SELECT q.*,
              (SELECT COUNT(*) FROM ReviewEngagementEvent e
                WHERE e.tenantId = q.tenantId AND e.qrCodeId = q.id AND e.eventType = 'page_view') AS scans
         FROM ReviewQRCode q WHERE ${where.join(" AND ")} ORDER BY q.createdAt DESC`,
      params,
    );
    return rows.map((r) => ({ ...mapQr(r), scans: Number(r.scans || 0) }));
  }
  async getQrCode(id: string): Promise<ReviewQrRow | null> {
    const r = await queryOne<any>(
      "SELECT * FROM ReviewQRCode WHERE tenantId = ? AND id = ? AND deletedAt IS NULL LIMIT 1",
      [this.tenantId, id],
    );
    return r ? mapQr(r) : null;
  }
  async createQrCode(input: {
    businessId: string;
    campaignId: string | null;
    label: string;
    placement: QrPlacement;
    fgColor: string;
    bgColor: string;
    includeLogo: boolean;
  }): Promise<ReviewQrRow> {
    const id = randomUUID();
    await execute(
      `INSERT INTO ReviewQRCode
        (id, tenantId, businessId, campaignId, label, placement, token, fgColor, bgColor, includeLogo, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
      [
        id,
        this.tenantId,
        input.businessId,
        input.campaignId,
        input.label,
        input.placement,
        generateReviewToken(),
        input.fgColor,
        input.bgColor,
        input.includeLogo ? 1 : 0,
      ],
    );
    return (await this.getQrCode(id))!;
  }
  async deleteQrCode(id: string): Promise<boolean> {
    const res: any = await execute(
      "UPDATE ReviewQRCode SET deletedAt = NOW(), status = 'inactive' WHERE tenantId = ? AND id = ? AND deletedAt IS NULL",
      [this.tenantId, id],
    );
    return !!res && Number(res.affectedRows ?? 0) > 0;
  }

  // ── Public-flow writes (always for the token's own tenant) ──
  async recordEvent(e: {
    businessId: string;
    campaignId: string | null;
    qrCodeId: string | null;
    visitorId: string;
    eventType: ReviewEventType;
    language?: string | null;
    rating?: number | null;
    platform?: string | null;
  }): Promise<{ recorded: boolean }> {
    if (e.eventType === "page_view") {
      // A refresh within the window is not a new scan.
      const recent = await queryOne<any>(
        `SELECT id FROM ReviewEngagementEvent
          WHERE tenantId = ? AND businessId = ? AND visitorId = ? AND eventType = 'page_view'
            AND qrCodeId <=> ? AND createdAt > ? LIMIT 1`,
        [
          this.tenantId,
          e.businessId,
          e.visitorId,
          e.qrCodeId,
          new Date(Date.now() - PAGE_VIEW_DEDUPE_MS),
        ],
      );
      if (recent) return { recorded: false };
    }
    await execute(
      `INSERT INTO ReviewEngagementEvent
        (id, tenantId, businessId, campaignId, qrCodeId, visitorId, eventType, language, rating, platform)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        randomUUID(),
        this.tenantId,
        e.businessId,
        e.campaignId,
        e.qrCodeId,
        e.visitorId,
        e.eventType,
        e.language ?? null,
        e.rating ?? null,
        e.platform ?? null,
      ],
    );
    return { recorded: true };
  }

  async countAiRequestsSince(businessId: string, since: Date): Promise<number> {
    const r = await queryOne<any>(
      "SELECT COUNT(*) AS n FROM ReviewAIRequest WHERE tenantId = ? AND businessId = ? AND createdAt > ?",
      [this.tenantId, businessId, since],
    );
    return Number(r?.n || 0);
  }
  async logAiRequest(r: {
    businessId: string;
    qrCodeId: string | null;
    kind: "generate" | "translate" | "shorten" | "expand";
    language: string | null;
    rating: number | null;
    inputChars: number;
    outputCount: number;
    tokensUsed: number | null;
    provider: string | null;
    model: string | null;
    success: boolean;
    error: string | null;
  }): Promise<void> {
    await execute(
      `INSERT INTO ReviewAIRequest
        (id, tenantId, businessId, qrCodeId, kind, language, rating, inputChars, outputCount,
         tokensUsed, provider, model, success, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        randomUUID(),
        this.tenantId,
        r.businessId,
        r.qrCodeId,
        r.kind,
        r.language,
        r.rating,
        r.inputChars,
        r.outputCount,
        r.tokensUsed,
        r.provider,
        r.model ? r.model.slice(0, 80) : null,
        r.success ? 1 : 0,
        r.error ? r.error.slice(0, 300) : null,
      ],
    );
  }
  async createApproval(a: {
    businessId: string;
    campaignId: string | null;
    qrCodeId: string | null;
    visitorId: string;
    rating: number;
    language: string;
    feedbackText: string;
    finalText: string;
    edited: boolean;
  }): Promise<string> {
    const id = randomUUID();
    await execute(
      `INSERT INTO ReviewCustomerApproval
        (id, tenantId, businessId, campaignId, qrCodeId, visitorId, rating, language, feedbackText,
         finalText, edited, consentAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        id,
        this.tenantId,
        a.businessId,
        a.campaignId,
        a.qrCodeId,
        a.visitorId,
        a.rating,
        a.language,
        a.feedbackText || null,
        a.finalText,
        a.edited ? 1 : 0,
      ],
    );
    return id;
  }

  // ── Overview numbers ──
  async overview(days: number, businessId?: string | null) {
    const since = new Date(Date.now() - days * 86_400_000);
    const params: any[] = [this.tenantId, since];
    const biz = businessId ? "AND businessId = ?" : "";
    if (businessId) params.push(businessId);
    const rows = await query<any>(
      `SELECT eventType, COUNT(*) AS total, COUNT(DISTINCT visitorId) AS visitors
         FROM ReviewEngagementEvent
        WHERE tenantId = ? AND createdAt > ? ${biz}
        GROUP BY eventType`,
      params,
    );
    const counts: Record<string, { total: number; visitors: number }> = {};
    for (const r of rows) {
      counts[String(r.eventType)] = {
        total: Number(r.total || 0),
        visitors: Number(r.visitors || 0),
      };
    }
    return counts;
  }
}

/** What a public token resolves to. */
export interface ResolvedPublicToken {
  tenantId: string;
  business: ReviewBusinessRow;
  qrCodeId: string | null;
  campaignId: string | null;
  campaignName: string | null;
}

/**
 * The one unscoped read: a QR token first (active, not deleted, campaign
 * active), else a business publicToken. The business must be active. Returns
 * null for anything else, which the caller reports as "not found".
 */
export async function resolvePublicToken(token: string): Promise<ResolvedPublicToken | null> {
  const qr = await queryOne<any>(
    `SELECT q.id AS qrId, q.tenantId, q.businessId, q.campaignId, c.name AS campaignName,
            c.status AS campaignStatus, c.deletedAt AS campaignDeletedAt
       FROM ReviewQRCode q
       LEFT JOIN ReviewCampaign c ON c.id = q.campaignId AND c.tenantId = q.tenantId
      WHERE q.token = ? AND q.status = 'active' AND q.deletedAt IS NULL
      LIMIT 1`,
    [token],
  );
  let tenantId: string;
  let businessId: string;
  let qrCodeId: string | null = null;
  let campaignId: string | null = null;
  let campaignName: string | null = null;
  if (qr) {
    if (qr.campaignId && (qr.campaignStatus !== "active" || qr.campaignDeletedAt)) return null;
    tenantId = String(qr.tenantId);
    businessId = String(qr.businessId);
    qrCodeId = String(qr.qrId);
    campaignId = qr.campaignId ? String(qr.campaignId) : null;
    campaignName = qr.campaignName ? String(qr.campaignName) : null;
  } else {
    const b = await queryOne<any>(
      "SELECT id, tenantId FROM ReviewBusiness WHERE publicToken = ? AND deletedAt IS NULL LIMIT 1",
      [token],
    );
    if (!b) return null;
    tenantId = String(b.tenantId);
    businessId = String(b.id);
  }
  const business = await new ReviewsRepo(tenantId).getBusiness(businessId);
  if (!business || business.status !== "active") return null;
  return { tenantId, business, qrCodeId, campaignId, campaignName };
}

// ─── Rate limiting (per process, sliding window) ────────────────────────────

const buckets = new Map<string, number[]>();
/** True when the call is allowed; false when `key` exceeded `max` per `windowMs`. */
export function rateLimit(key: string, max: number, windowMs = 60_000): boolean {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) {
    buckets.set(key, hits);
    return false;
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 20_000) {
    for (const [k, v] of buckets) if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
  }
  return true;
}
export function __resetRateLimitsForTests(): void {
  buckets.clear();
}
