/**
 * reviews.ts — server functions of the Reviews module.
 *
 * Dashboard functions: the tenant always comes from the session (never from
 * the browser), every input is validated with Zod, writes need the
 * `manage_reviews` permission, and every read/write goes through the
 * tenant-scoped ReviewsRepo.
 *
 * Public functions (`/review/<token>`): no login. The random token is the only
 * credential; the tenant is resolved from the token's own row. POSTs are rate
 * limited per IP and refused when an Origin header names another host.
 *
 * Fairness: nothing here branches on the rating except the AI wording rule.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  FEEDBACK_MAX,
  PUBLIC_EVENT_TYPES,
  QR_PLACEMENTS,
  REVIEW_LANGUAGES,
  REVIEW_TEXT_MAX,
  REVIEW_TEXT_MIN,
  SOCIAL_PLATFORMS,
  buildDraftPrompt,
  buildTransformPrompt,
  cleanDrafts,
  isShownPlatform,
  isValidReviewToken,
  isValidVisitorId,
  parseDraftsReply,
  publicReviewUrl,
  sanitizeServices,
  sanitizeSocialLinks,
  validateGoogleReviewUrl,
  validateLogoUrl,
  GOOGLE_LINK_HELP_STEPS,
  type ReviewLanguage,
  type SocialLink,
} from "./reviews-model";

const MSG_NOT_FOUND = "This review link is not available.";
const MSG_RATE = "Too many requests. Please wait a moment and try again.";
const MSG_AI_FAILED =
  "We could not prepare suggestions right now. You can write your review in your own words.";

// ─── Request helpers ────────────────────────────────────────────────────────

async function requestInfo(): Promise<{ ip: string; origin: string | null; host: string | null }> {
  try {
    const { getRequestHeaders } = await import("@tanstack/react-start/server");
    const h: any = getRequestHeaders();
    const get = (k: string) => (typeof h?.get === "function" ? h.get(k) : h?.[k]) ?? null;
    const fwd = String(get("x-forwarded-for") || "");
    const ip = fwd.split(",")[0].trim() || String(get("x-real-ip") || "").trim() || "unknown";
    return { ip, origin: get("origin"), host: get("x-forwarded-host") || get("host") };
  } catch {
    return { ip: "unknown", origin: null, host: null };
  }
}

/** The origin public links are built on: APP_ORIGIN, else the request's own origin. */
async function publicOrigin(): Promise<string> {
  const configured = String(process.env.APP_ORIGIN || "").trim();
  if (/^https?:\/\//.test(configured)) return configured.replace(/\/+$/, "");
  const { resolveRequestOrigin } = await import("./auth.server");
  return resolveRequestOrigin("https://bookmytime.tech");
}

async function limit(bucket: string, max: number): Promise<void> {
  const { rateLimit } = await import("./reviews.server");
  const { ip } = await requestInfo();
  if (!rateLimit(`${bucket}:${ip}`, max)) throw new Error(MSG_RATE);
}

/** CSRF guard for public POSTs: an Origin header, when present, must be this host. */
async function assertSameOrigin(): Promise<void> {
  const { origin, host } = await requestInfo();
  if (!origin || !host) return;
  let originHost = "";
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new Error("Request refused.");
  }
  if (originHost.toLowerCase() !== String(host).split(",")[0].trim().toLowerCase()) {
    throw new Error("Request refused.");
  }
}

async function tenantContext(write: boolean) {
  const { verifySession } = await import("./auth.server");
  const user: any = await verifySession();
  if (!user || !user.tenantId) throw new Error("Unauthorized");
  if (write) {
    const { assertCanPerform } = await import("./staff-permissions");
    assertCanPerform(user.role, "manage_reviews");
  }
  const { ReviewsRepo } = await import("./reviews.server");
  return { user, repo: new ReviewsRepo(String(user.tenantId)) };
}

const parse = <S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> => {
  const r = schema.safeParse(data);
  if (!r.success) {
    const first = r.error.issues[0];
    throw new Error(
      first ? `${first.path.join(".") || "input"}: ${first.message}` : "Invalid input",
    );
  }
  return r.data;
};

const idSchema = z.string().trim().min(8).max(64);
const optText = (max: number) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((v) => (v && v.trim() ? v.replace(/\s+/g, " ").trim() : null));

// ─── Businesses ─────────────────────────────────────────────────────────────

const businessSchema = z.object({
  id: idSchema.nullish(),
  name: z.string().trim().min(2).max(160),
  category: optText(120),
  description: z
    .string()
    .max(1200)
    .nullish()
    .transform((v) => (v && v.trim() ? v.trim() : null)),
  address: optText(500),
  googleReviewUrl: z.string().max(2100).nullish(),
  website: z.string().max(500).nullish(),
  phone: optText(40),
  logoUrl: z.string().max(340_000).nullish(),
  services: z.array(z.string().max(80)).max(60).default([]),
  socialLinks: z
    .array(z.object({ platform: z.enum(SOCIAL_PLATFORMS), url: z.string().max(500) }))
    .max(SOCIAL_PLATFORMS.length * 2)
    .default([]),
  defaultLanguage: z.enum(REVIEW_LANGUAGES).default("en"),
  status: z.enum(["active", "inactive"]).default("active"),
});

function toBusinessInput(d: z.infer<typeof businessSchema>) {
  let googleReviewUrl: string | null = null;
  if (d.googleReviewUrl && d.googleReviewUrl.trim()) {
    const g = validateGoogleReviewUrl(d.googleReviewUrl);
    if (!g.valid) throw new Error(`Google review link: ${g.reason}`);
    googleReviewUrl = g.normalized;
  }
  const logo = validateLogoUrl(d.logoUrl);
  if (!logo.ok) throw new Error(logo.error);
  let website: string | null = null;
  if (d.website && d.website.trim()) {
    const w = sanitizeSocialLinks([{ platform: "website", url: d.website }]);
    if (!w.length) throw new Error("Website: use your public https website address.");
    website = w[0].url;
  }
  const socialLinks: SocialLink[] = sanitizeSocialLinks(d.socialLinks);
  if (socialLinks.length !== new Set(d.socialLinks.map((s) => s.platform)).size) {
    throw new Error("One of the social links is not valid. Check the highlighted rows.");
  }
  return {
    name: d.name,
    category: d.category,
    description: d.description,
    address: d.address,
    googleReviewUrl,
    website,
    phone: d.phone,
    logoUrl: logo.value,
    services: sanitizeServices(d.services),
    socialLinks,
    defaultLanguage: d.defaultLanguage,
    status: d.status,
  };
}

export const listReviewBusinessesServerFn = createServerFn({ method: "GET" }).handler(async () => {
  const { repo } = await tenantContext(false);
  const origin = await publicOrigin();
  const businesses = await repo.listBusinesses();
  return businesses.map((b) => ({ ...b, publicUrl: publicReviewUrl(origin, b.publicToken) }));
});

export const saveReviewBusinessServerFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => parse(businessSchema, data))
  .handler(async ({ data }) => {
    const { repo } = await tenantContext(true);
    const input = toBusinessInput(data);
    const saved = data.id
      ? await repo.updateBusiness(data.id, input)
      : await repo.createBusiness(input);
    if (!saved) throw new Error("Business not found.");
    return { ...saved, publicUrl: publicReviewUrl(await publicOrigin(), saved.publicToken) };
  });

export const deleteReviewBusinessServerFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => parse(z.object({ id: idSchema }), data))
  .handler(async ({ data }) => {
    const { repo } = await tenantContext(true);
    if (!(await repo.deleteBusiness(data.id))) throw new Error("Business not found.");
    return { success: true as const };
  });

/** Read-only prefill from the account's existing business profile. */
export const reviewBusinessFromSetupServerFn = createServerFn({ method: "GET" }).handler(
  async () => {
    const { user } = await tenantContext(false);
    const { queryOne } = await import("./db");
    const tenantId = String(user.tenantId);
    const [profile, owner] = await Promise.all([
      queryOne<any>("SELECT * FROM ClinicProfile WHERE tenantId = ? LIMIT 1", [tenantId]).catch(
        () => null,
      ),
      queryOne<any>(
        "SELECT clinicName, phone, email, profession FROM User WHERE tenantId = ? ORDER BY createdAt ASC LIMIT 1",
        [tenantId],
      ).catch(() => null),
    ]);
    const services = String(profile?.services || "")
      .split(/[,\n;|]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const social: Array<{ platform: string; url: string }> = [];
    const add = (platform: string, value: unknown) => {
      const v = String(value ?? "").trim();
      if (v) social.push({ platform, url: v });
    };
    add("instagram", profile?.instagramUrl ?? profile?.instagram);
    add("facebook", profile?.facebookUrl ?? profile?.facebook);
    add("whatsapp", profile?.whatsappNo);
    add("website", profile?.website ?? profile?.websiteUrl);
    return {
      name: String(profile?.clinicName || owner?.clinicName || user.clinicName || "").trim(),
      category: String(profile?.profession || owner?.profession || "").trim() || null,
      description: String(profile?.shortDescription || "").trim() || null,
      phone: String(profile?.contactNo || profile?.phone || owner?.phone || "").trim() || null,
      website: String(profile?.website ?? "").trim() || null,
      address: String(profile?.address || "").trim() || null,
      logoUrl: profile?.logoUrl || null,
      services: sanitizeServices(services),
      socialLinks: sanitizeSocialLinks(social),
    };
  },
);

export const validateGoogleReviewUrlServerFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => parse(z.object({ url: z.string().max(2100) }), data))
  .handler(async ({ data }) => {
    await tenantContext(false);
    await limit("rv-validate", 60);
    return { ...validateGoogleReviewUrl(data.url), helpSteps: [...GOOGLE_LINK_HELP_STEPS] };
  });

// ─── Campaigns ──────────────────────────────────────────────────────────────

export const listReviewCampaignsServerFn = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    parse(z.object({ businessId: idSchema.nullish() }).default({}), data ?? {}),
  )
  .handler(async ({ data }) => {
    const { repo } = await tenantContext(false);
    return repo.listCampaigns(data.businessId ?? null);
  });

export const saveReviewCampaignServerFn = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    parse(
      z.object({
        id: idSchema.nullish(),
        businessId: idSchema.nullish(),
        name: z.string().trim().min(2).max(120),
        description: optText(500),
        status: z.enum(["active", "paused"]).default("active"),
      }),
      data,
    ),
  )
  .handler(async ({ data }) => {
    const { repo } = await tenantContext(true);
    if (data.id) {
      // A campaign never moves between businesses: businessId is ignored on edit.
      const saved = await repo.updateCampaign(data.id, {
        name: data.name,
        description: data.description,
        status: data.status,
      });
      if (!saved) throw new Error("Campaign not found.");
      return saved;
    }
    if (!data.businessId || !(await repo.getBusiness(data.businessId))) {
      throw new Error("Choose a business for the campaign.");
    }
    return repo.createCampaign({
      businessId: data.businessId,
      name: data.name,
      description: data.description,
    });
  });

export const deleteReviewCampaignServerFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => parse(z.object({ id: idSchema }), data))
  .handler(async ({ data }) => {
    const { repo } = await tenantContext(true);
    if (!(await repo.deleteCampaign(data.id))) throw new Error("Campaign not found.");
    return { success: true as const };
  });

// ─── QR codes ───────────────────────────────────────────────────────────────

export const listReviewQrCodesServerFn = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    parse(
      z.object({ businessId: idSchema.nullish(), campaignId: idSchema.nullish() }).default({}),
      data ?? {},
    ),
  )
  .handler(async ({ data }) => {
    const { repo } = await tenantContext(false);
    const origin = await publicOrigin();
    const rows = await repo.listQrCodes({
      businessId: data.businessId,
      campaignId: data.campaignId,
    });
    return rows.map((q) => ({ ...q, url: publicReviewUrl(origin, q.token) }));
  });

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #000000");

export const createReviewQrCodeServerFn = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    parse(
      z.object({
        businessId: idSchema,
        campaignId: idSchema.nullish(),
        label: z.string().trim().min(2).max(120),
        placement: z.enum(QR_PLACEMENTS).default("other"),
        fgColor: hex.default("#000000"),
        bgColor: hex.default("#FFFFFF"),
        includeLogo: z.boolean().default(false),
      }),
      data,
    ),
  )
  .handler(async ({ data }) => {
    const { repo } = await tenantContext(true);
    await limit("rv-qr", 30);
    const business = await repo.getBusiness(data.businessId);
    if (!business) throw new Error("Choose a business for the QR code.");
    if (data.campaignId) {
      const c = await repo.getCampaign(data.campaignId);
      if (!c || c.businessId !== business.id)
        throw new Error("That campaign belongs to another business.");
    }
    if (data.includeLogo) {
      const { canEmbedLogo } = await import("./reviews-qr.server");
      if (!(await canEmbedLogo(business.logoUrl))) {
        throw new Error("Upload a logo for this business first (Businesses → Edit → Logo).");
      }
    }
    const qr = await repo.createQrCode({
      businessId: business.id,
      campaignId: data.campaignId ?? null,
      label: data.label,
      placement: data.placement,
      fgColor: data.fgColor.toUpperCase(),
      bgColor: data.bgColor.toUpperCase(),
      includeLogo: data.includeLogo,
    });
    return { ...qr, scans: 0, url: publicReviewUrl(await publicOrigin(), qr.token) };
  });

export const deleteReviewQrCodeServerFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => parse(z.object({ id: idSchema }), data))
  .handler(async ({ data }) => {
    const { repo } = await tenantContext(true);
    if (!(await repo.deleteQrCode(data.id))) throw new Error("QR code not found.");
    return { success: true as const };
  });

/** The QR code as SVG (the browser rasterises PNG from it). Tenant-scoped. */
export const getReviewQrImageServerFn = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    parse(z.object({ id: idSchema.nullish(), businessId: idSchema.nullish() }), data),
  )
  .handler(async ({ data }) => {
    const { repo } = await tenantContext(false);
    const { buildQrSvg, qrFileName } = await import("./reviews-qr.server");
    const origin = await publicOrigin();
    if (data.id) {
      const qr = await repo.getQrCode(data.id);
      if (!qr) throw new Error("QR code not found.");
      const business = await repo.getBusiness(qr.businessId);
      const svg = await buildQrSvg({
        url: publicReviewUrl(origin, qr.token),
        fgColor: qr.fgColor,
        bgColor: qr.bgColor,
        includeLogo: qr.includeLogo,
        logoUrl: business?.logoUrl,
      });
      return {
        svg,
        fileBase: qrFileName(qr.label, "svg").replace(/\.svg$/, ""),
        url: publicReviewUrl(origin, qr.token),
      };
    }
    if (data.businessId) {
      const business = await repo.getBusiness(data.businessId);
      if (!business) throw new Error("Business not found.");
      const url = publicReviewUrl(origin, business.publicToken);
      const svg = await buildQrSvg({ url, fgColor: "#000000", bgColor: "#FFFFFF" });
      return { svg, fileBase: qrFileName(business.name, "svg").replace(/\.svg$/, ""), url };
    }
    throw new Error("Choose a QR code.");
  });

// ─── Overview ───────────────────────────────────────────────────────────────

export const getReviewsOverviewServerFn = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    parse(
      z
        .object({
          days: z.number().int().min(1).max(365).default(30),
          businessId: idSchema.nullish(),
        })
        .default({}),
      data ?? {},
    ),
  )
  .handler(async ({ data }) => {
    const { repo } = await tenantContext(false);
    const counts = await repo.overview(data.days, data.businessId);
    const step = (k: string) => counts[k]?.visitors ?? 0;
    return {
      days: data.days,
      totals: Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v.total])),
      funnel: [
        { key: "page_view", label: "Opened page", visitors: step("page_view") },
        { key: "rating_selected", label: "Rated", visitors: step("rating_selected") },
        {
          key: "feedback_submitted",
          label: "Shared feedback",
          visitors: step("feedback_submitted"),
        },
        { key: "ai_generated", label: "Got AI drafts", visitors: step("ai_generated") },
        { key: "draft_approved", label: "Approved", visitors: step("draft_approved") },
        { key: "google_opened", label: "Opened Google", visitors: step("google_opened") },
      ],
      note: "Google page opens are not published reviews.",
    };
  });

// ─── AI (shared by the dashboard preview and the public page) ───────────────

const AI_DAILY_CAP = () => Math.max(1, Number(process.env.REVIEW_AI_DAILY_CAP) || 300);

type AiKind = "generate" | "translate" | "shorten" | "expand";

async function runReviewAi(input: {
  repo: import("./reviews.server").ReviewsRepo;
  business: import("./reviews.server").ReviewBusinessRow;
  qrCodeId: string | null;
  kind: AiKind;
  language: ReviewLanguage;
  rating: number | null;
  text: string;
}): Promise<string[]> {
  const since = new Date(Date.now() - 86_400_000);
  if ((await input.repo.countAiRequestsSince(input.business.id, since)) >= AI_DAILY_CAP()) {
    const err: any = new Error(
      "Suggestions are paused for today. You can write your review yourself.",
    );
    err.status = 429;
    throw err;
  }
  const { aiGenerate } = await import("./ai-client");
  const rating = input.rating ?? 5;
  const p =
    input.kind === "generate"
      ? buildDraftPrompt({
          business: {
            name: input.business.name,
            category: input.business.category,
            description: input.business.description,
            services: input.business.services,
          },
          rating,
          language: input.language,
          feedback: input.text,
        })
      : buildTransformPrompt({ mode: input.kind, text: input.text, language: input.language });
  try {
    const r = await aiGenerate({
      system: p.system,
      prompt: p.prompt,
      json: true,
      maxOutputTokens: 900,
      temperature: input.kind === "generate" ? 0.7 : 0.4,
      tag: `Reviews ${input.kind}`,
    });
    const drafts = cleanDrafts(parseDraftsReply(r.text), {
      rating: input.kind === "generate" ? rating : input.rating,
      count: input.kind === "generate" ? 3 : 2,
    });
    await input.repo
      .logAiRequest({
        businessId: input.business.id,
        qrCodeId: input.qrCodeId,
        kind: input.kind,
        language: input.language,
        rating: input.rating,
        inputChars: input.text.length,
        outputCount: drafts.length,
        tokensUsed: r.tokensUsed,
        provider: r.provider,
        model: r.model,
        success: drafts.length > 0,
        error: drafts.length > 0 ? null : "no_usable_drafts",
      })
      .catch(() => {});
    if (drafts.length === 0) throw new Error(MSG_AI_FAILED);
    return drafts;
  } catch (err: any) {
    if (err?.message === MSG_AI_FAILED) throw err;
    await input.repo
      .logAiRequest({
        businessId: input.business.id,
        qrCodeId: input.qrCodeId,
        kind: input.kind,
        language: input.language,
        rating: input.rating,
        inputChars: input.text.length,
        outputCount: 0,
        tokensUsed: null,
        provider: err?.provider ?? null,
        model: null,
        success: false,
        error: String(err?.message || "ai_failed"),
      })
      .catch(() => {});
    throw new Error(MSG_AI_FAILED);
  }
}

/** Dashboard preview of the drafts a customer would see. */
export const previewReviewDraftsServerFn = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    parse(
      z.object({
        businessId: idSchema,
        rating: z.number().int().min(1).max(5),
        language: z.enum(REVIEW_LANGUAGES),
        feedback: z.string().max(FEEDBACK_MAX).default(""),
      }),
      data,
    ),
  )
  .handler(async ({ data }) => {
    const { repo } = await tenantContext(false);
    await limit("rv-ai-preview", 20);
    const business = await repo.getBusiness(data.businessId);
    if (!business) throw new Error("Business not found.");
    const drafts = await runReviewAi({
      repo,
      business,
      qrCodeId: null,
      kind: "generate",
      language: data.language,
      rating: data.rating,
      text: data.feedback,
    });
    return { drafts };
  });

// ─── Public page ────────────────────────────────────────────────────────────

const tokenSchema = z.string().refine((t) => isValidReviewToken(t), "Invalid link");
const visitorSchema = z.string().refine((v) => isValidVisitorId(v), "Invalid visitor");

async function resolveOr404(token: string) {
  const { resolvePublicToken, ReviewsRepo } = await import("./reviews.server");
  const resolved = await resolvePublicToken(token);
  if (!resolved) throw new Error(MSG_NOT_FOUND);
  return { ...resolved, repo: new ReviewsRepo(resolved.tenantId) };
}

export const getPublicReviewPageServerFn = createServerFn({ method: "GET" })
  .validator((data: unknown) => parse(z.object({ token: tokenSchema }), data))
  .handler(async ({ data }) => {
    await limit("rv-pub-get", 90);
    const { business, campaignName } = await resolveOr404(data.token);
    // Never return the Google URL or internal ids here.
    return {
      name: business.name,
      category: business.category,
      description: business.description,
      logoUrl: business.logoUrl,
      defaultLanguage: business.defaultLanguage,
      campaignName,
      googleConfigured: !!business.googleReviewUrl,
      socialLinks: business.socialLinks,
      services: business.services.slice(0, 8),
      maxChars: REVIEW_TEXT_MAX,
    };
  });

const feedbackSchema = z.discriminatedUnion("mode", [
  z.object({
    token: tokenSchema,
    mode: z.literal("generate"),
    visitorId: visitorSchema,
    rating: z.number().int().min(1).max(5),
    language: z.enum(REVIEW_LANGUAGES),
    feedback: z.string().max(FEEDBACK_MAX).default(""),
  }),
  z.object({
    token: tokenSchema,
    mode: z.enum(["translate", "shorten", "expand"]),
    visitorId: visitorSchema.optional(),
    language: z.enum(REVIEW_LANGUAGES),
    rating: z.number().int().min(1).max(5).optional(),
    text: z.string().trim().min(REVIEW_TEXT_MIN).max(REVIEW_TEXT_MAX),
  }),
]);

export const publicReviewFeedbackServerFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => parse(feedbackSchema, data))
  .handler(async ({ data }) => {
    await assertSameOrigin();
    await limit("rv-pub-ai", 10);
    const ctx = await resolveOr404(data.token);
    const isGenerate = data.mode === "generate";
    const drafts = await runReviewAi({
      repo: ctx.repo,
      business: ctx.business,
      qrCodeId: ctx.qrCodeId,
      kind: data.mode,
      language: data.language,
      rating: data.rating ?? null,
      text: isGenerate ? data.feedback : data.text,
    });
    if (data.visitorId) {
      await ctx.repo
        .recordEvent({
          businessId: ctx.business.id,
          campaignId: ctx.campaignId,
          qrCodeId: ctx.qrCodeId,
          visitorId: data.visitorId,
          eventType: "ai_generated",
          language: data.language,
          rating: data.rating ?? null,
        })
        .catch(() => {});
    }
    return { drafts };
  });

export const publicReviewApproveServerFn = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    parse(
      z.object({
        token: tokenSchema,
        visitorId: visitorSchema,
        rating: z.number().int().min(1).max(5),
        language: z.enum(REVIEW_LANGUAGES),
        feedback: z.string().max(FEEDBACK_MAX).default(""),
        finalText: z.string().trim().min(REVIEW_TEXT_MIN).max(REVIEW_TEXT_MAX),
        edited: z.boolean().default(false),
        // The customer must confirm this is their own honest review.
        confirmed: z.literal(true),
      }),
      data,
    ),
  )
  .handler(async ({ data }) => {
    await assertSameOrigin();
    await limit("rv-pub-approve", 6);
    const ctx = await resolveOr404(data.token);
    const googleUrl = ctx.business.googleReviewUrl;
    if (!googleUrl) {
      const err: any = new Error("This business has not set up its Google review link yet.");
      err.status = 409;
      throw err;
    }
    await ctx.repo.createApproval({
      businessId: ctx.business.id,
      campaignId: ctx.campaignId,
      qrCodeId: ctx.qrCodeId,
      visitorId: data.visitorId,
      rating: data.rating,
      language: data.language,
      feedbackText: data.feedback,
      finalText: data.finalText,
      edited: data.edited,
    });
    await ctx.repo.recordEvent({
      businessId: ctx.business.id,
      campaignId: ctx.campaignId,
      qrCodeId: ctx.qrCodeId,
      visitorId: data.visitorId,
      eventType: "draft_approved",
      language: data.language,
      rating: data.rating,
    });
    // The same Google link for every rating.
    return { jobId: null, googleUrl };
  });

export const publicReviewEventServerFn = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    parse(
      z.object({
        token: tokenSchema,
        visitorId: visitorSchema,
        eventType: z.enum(PUBLIC_EVENT_TYPES),
        rating: z.number().int().min(1).max(5).optional(),
        language: z.enum(REVIEW_LANGUAGES).optional(),
        platform: z.enum(SOCIAL_PLATFORMS).optional(),
      }),
      data,
    ),
  )
  .handler(async ({ data }) => {
    await assertSameOrigin();
    await limit("rv-pub-event", 60);
    const ctx = await resolveOr404(data.token);
    if (data.eventType === "social_opened") {
      if (!isShownPlatform(ctx.business.socialLinks, data.platform)) {
        throw new Error("Unknown link.");
      }
    }
    const res = await ctx.repo.recordEvent({
      businessId: ctx.business.id,
      campaignId: ctx.campaignId,
      qrCodeId: ctx.qrCodeId,
      visitorId: data.visitorId,
      eventType: data.eventType,
      language: data.language ?? null,
      rating: data.rating ?? null,
      platform: data.eventType === "social_opened" ? data.platform! : null,
    });
    return { recorded: res.recorded };
  });
