/**
 * reviews-model.ts — pure, isomorphic rules of the Reviews module.
 *
 * No I/O. Used by the server (validation before every write) and by the
 * dashboard / public page (live feedback), so both always agree.
 *
 * Non-negotiables enforced here:
 *  - Fairness: nothing in this module depends on the rating except the
 *    wording guidance for the AI. Every rating reaches the same Google link.
 *  - AI only rewrites the customer's own words (prompt + cleanDrafts).
 *  - Only allow-listed hosts: Google review links on Google domains, social
 *    links on each platform's own domains. No network access (no SSRF).
 */

// ─── Enums ──────────────────────────────────────────────────────────────────

export const REVIEW_LANGUAGES = ["en", "hi", "mr", "hinglish"] as const;
export type ReviewLanguage = (typeof REVIEW_LANGUAGES)[number];
export const LANGUAGE_LABELS: Record<ReviewLanguage, string> = {
  en: "English",
  hi: "हिन्दी (Hindi)",
  mr: "मराठी (Marathi)",
  hinglish: "Hinglish",
};
/** Web Speech API language for voice input. Hinglish is spoken Hindi/English. */
export const SPEECH_LANG: Record<ReviewLanguage, string> = {
  en: "en-IN",
  hi: "hi-IN",
  mr: "mr-IN",
  hinglish: "hi-IN",
};

export const QR_PLACEMENTS = [
  "reception",
  "billing",
  "thank_you",
  "whatsapp",
  "website",
  "invoice",
  "other",
] as const;
export type QrPlacement = (typeof QR_PLACEMENTS)[number];
export const PLACEMENT_LABELS: Record<QrPlacement, string> = {
  reception: "Reception desk",
  billing: "Billing counter",
  thank_you: "Thank-you card",
  whatsapp: "WhatsApp message",
  website: "Website",
  invoice: "Invoice / receipt",
  other: "Other",
};

export const REVIEW_EVENT_TYPES = [
  "page_view",
  "rating_selected",
  "feedback_submitted",
  "ai_generated",
  "draft_approved",
  "review_copied",
  "google_opened",
  "customer_reported_done",
  "social_opened",
] as const;
export type ReviewEventType = (typeof REVIEW_EVENT_TYPES)[number];
/** Events the public page may record itself (the rest are written by the server). */
export const PUBLIC_EVENT_TYPES = [
  "page_view",
  "rating_selected",
  "feedback_submitted",
  "review_copied",
  "google_opened",
  "customer_reported_done",
  "social_opened",
] as const satisfies readonly ReviewEventType[];
export type PublicReviewEventType = (typeof PUBLIC_EVENT_TYPES)[number];

export const REVIEW_TEXT_MAX = 1000;
export const REVIEW_TEXT_MIN = 8;
export const FEEDBACK_MAX = 1500;
export const SERVICES_MAX = 30;
export const LOGO_DATA_URL_MAX = 330_000;
/** A refresh within this window is not a new scan. */
export const PAGE_VIEW_DEDUPE_MS = 30 * 60_000;

// ─── Tokens ─────────────────────────────────────────────────────────────────

const TOKEN_RE = /^[A-Za-z0-9_-]{16,40}$/;
export function isValidReviewToken(token: unknown): token is string {
  return typeof token === "string" && TOKEN_RE.test(token);
}
const VISITOR_RE = /^[a-f0-9]{32}$/;
export function isValidVisitorId(id: unknown): id is string {
  return typeof id === "string" && VISITOR_RE.test(id);
}

/** The public URL a QR code or a business link opens. */
export function publicReviewUrl(origin: string, token: string): string {
  return `${String(origin).replace(/\/+$/, "")}/review/${token}`;
}

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
}

// ─── Google review link ─────────────────────────────────────────────────────

export type GoogleUrlKind = "short_link" | "write_review" | "maps" | "search";
export interface GoogleUrlResult {
  valid: boolean;
  kind: GoogleUrlKind | null;
  normalized: string | null;
  reason: string | null;
}

const GOOGLE_ROOTS = ["google.com", "google.co.in", "google.in"];
const isGoogleHost = (h: string) => GOOGLE_ROOTS.some((r) => h === r || h.endsWith(`.${r}`));

/** Parses an http(s) URL the way the validators need: https only, no credentials, no odd ports. */
function parseHttpsUrl(
  raw: string,
  maxLen = 2000,
): { ok: true; url: URL } | { ok: false; reason: string } {
  let input = String(raw ?? "").trim();
  if (!input) return { ok: false, reason: "Paste a link." };
  if (input.length > maxLen) return { ok: false, reason: "This link is too long." };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) input = `https://${input}`;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return { ok: false, reason: "This is not a valid link." };
  }
  if (url.protocol === "http:") url.protocol = "https:";
  if (url.protocol !== "https:") return { ok: false, reason: "Only https links are allowed." };
  if (url.username || url.password)
    return { ok: false, reason: "Links with a login are not allowed." };
  if (url.port && url.port !== "443")
    return { ok: false, reason: "Links with a port are not allowed." };
  url.port = "";
  return { ok: true, url };
}

/**
 * Validates and normalises a Google review link. Pure: never fetched, so a
 * pasted URL can't make the server call an internal address.
 */
export function validateGoogleReviewUrl(raw: string): GoogleUrlResult {
  const bad = (reason: string): GoogleUrlResult => ({
    valid: false,
    kind: null,
    normalized: null,
    reason,
  });
  const parsed = parseHttpsUrl(raw);
  if (!parsed.ok) return bad(parsed.reason);
  const url = parsed.url;
  const host = url.hostname.toLowerCase();
  const path = url.pathname;

  if (host === "g.page") {
    const m = /^\/r\/([A-Za-z0-9_-]+)(\/review)?\/?$/.exec(path);
    if (!m) return bad("A g.page link must look like g.page/r/<id>/review.");
    return {
      valid: true,
      kind: "short_link",
      normalized: `https://g.page/r/${m[1]}/review`,
      reason: null,
    };
  }
  if (host === "g.co" || host === "maps.app.goo.gl" || host === "goo.gl") {
    if (path.length < 2) return bad("This short link is incomplete.");
    if (host === "goo.gl" && !path.startsWith("/maps")) {
      return bad("Only Google Maps goo.gl links are allowed.");
    }
    return {
      valid: true,
      kind: "short_link",
      normalized: `https://${host}${path}${url.search}`,
      reason: null,
    };
  }
  if (isGoogleHost(host)) {
    if (/^\/local\/writereview\/?$/.test(path)) {
      const placeId = url.searchParams.get("placeid");
      if (!placeId || !/^[A-Za-z0-9_-]{10,200}$/.test(placeId)) {
        return bad("The review link is missing its place id.");
      }
      return {
        valid: true,
        kind: "write_review",
        normalized: `https://search.google.com/local/writereview?placeid=${placeId}`,
        reason: null,
      };
    }
    if (path.startsWith("/maps")) {
      return { valid: true, kind: "maps", normalized: url.toString(), reason: null };
    }
    if ((path === "/search" && url.searchParams.get("q")) || /lrd=/.test(url.hash)) {
      return { valid: true, kind: "search", normalized: url.toString(), reason: null };
    }
    return bad("This Google link does not open your review page.");
  }
  return bad("Only Google review links are allowed (g.page, google.com, maps.app.goo.gl).");
}

/** How to find the Google review link (shown next to the field). */
export const GOOGLE_LINK_HELP_STEPS = [
  "Search for your business name on Google.",
  "Open your Google Business Profile in the results.",
  "Click “Read reviews”.",
  "Click “Get more reviews” (or “Ask for reviews”).",
  "Copy the link Google shows you.",
  "Paste it here.",
] as const;

// ─── Social links ───────────────────────────────────────────────────────────

export const SOCIAL_PLATFORMS = [
  "instagram",
  "facebook",
  "youtube",
  "x",
  "linkedin",
  "whatsapp",
  "threads",
  "telegram",
  "pinterest",
  "snapchat",
  "tiktok",
  "website",
] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export interface SocialPlatformInfo {
  label: string;
  cta: string;
  /** Brand tile background and glyph colour. */
  tile: string;
  glyph: string;
  /** Hosts a link may point at (exact or subdomain of these). Empty = any public host (website). */
  hosts: readonly string[];
  placeholder: string;
  /** Builds the canonical link from a bare handle / number, or null when invalid. */
  fromHandle: (handle: string) => string | null;
}

const HANDLE_RE = /^[A-Za-z0-9._-]{1,60}$/;
const handle = (h: string) => {
  const v = h.trim().replace(/^@/, "");
  return HANDLE_RE.test(v) ? v : null;
};

export const SOCIAL_PLATFORM_INFO: Record<SocialPlatform, SocialPlatformInfo> = {
  instagram: {
    label: "Instagram",
    cta: "Follow us on Instagram",
    tile: "#E4405F",
    glyph: "#FFFFFF",
    hosts: ["instagram.com", "instagr.am"],
    placeholder: "@yourbusiness or instagram.com/yourbusiness",
    fromHandle: (h) => (handle(h) ? `https://www.instagram.com/${handle(h)}/` : null),
  },
  facebook: {
    label: "Facebook",
    cta: "Like us on Facebook",
    tile: "#0866FF",
    glyph: "#FFFFFF",
    hosts: ["facebook.com", "fb.com", "fb.me"],
    placeholder: "yourbusiness or facebook.com/yourbusiness",
    fromHandle: (h) => (handle(h) ? `https://www.facebook.com/${handle(h)}` : null),
  },
  youtube: {
    label: "YouTube",
    cta: "Subscribe on YouTube",
    tile: "#FF0000",
    glyph: "#FFFFFF",
    hosts: ["youtube.com", "youtu.be"],
    placeholder: "@yourchannel or youtube.com/@yourchannel",
    fromHandle: (h) =>
      handle(h) ? `https://www.youtube.com/@${handle(h)}?sub_confirmation=1` : null,
  },
  x: {
    label: "X (Twitter)",
    cta: "Follow us on X",
    tile: "#000000",
    glyph: "#FFFFFF",
    hosts: ["x.com", "twitter.com"],
    placeholder: "@yourbusiness or x.com/yourbusiness",
    fromHandle: (h) => (handle(h) ? `https://x.com/${handle(h)}` : null),
  },
  linkedin: {
    label: "LinkedIn",
    cta: "Follow us on LinkedIn",
    tile: "#0A66C2",
    glyph: "#FFFFFF",
    hosts: ["linkedin.com", "lnkd.in"],
    placeholder: "company-name or linkedin.com/company/company-name",
    fromHandle: (h) => (handle(h) ? `https://www.linkedin.com/company/${handle(h)}` : null),
  },
  whatsapp: {
    label: "WhatsApp",
    cta: "Chat with us on WhatsApp",
    tile: "#25D366",
    glyph: "#FFFFFF",
    hosts: ["wa.me", "whatsapp.com"],
    placeholder: "+91 98765 43210 or wa.me/919876543210",
    fromHandle: (h) => {
      const digits = h.replace(/[\s()+-]/g, "");
      if (!/^\d{10,15}$/.test(digits)) return null;
      return `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}`;
    },
  },
  threads: {
    label: "Threads",
    cta: "Follow us on Threads",
    tile: "#000000",
    glyph: "#FFFFFF",
    hosts: ["threads.net", "threads.com"],
    placeholder: "@yourbusiness or threads.net/@yourbusiness",
    fromHandle: (h) => (handle(h) ? `https://www.threads.net/@${handle(h)}` : null),
  },
  telegram: {
    label: "Telegram",
    cta: "Join us on Telegram",
    tile: "#26A5E4",
    glyph: "#FFFFFF",
    hosts: ["t.me", "telegram.me"],
    placeholder: "@yourchannel or t.me/yourchannel",
    fromHandle: (h) => (handle(h) ? `https://t.me/${handle(h)}` : null),
  },
  pinterest: {
    label: "Pinterest",
    cta: "Follow us on Pinterest",
    tile: "#BD081C",
    glyph: "#FFFFFF",
    hosts: ["pinterest.com", "pinterest.co.in", "pin.it"],
    placeholder: "yourbusiness or pinterest.com/yourbusiness",
    fromHandle: (h) => (handle(h) ? `https://www.pinterest.com/${handle(h)}/` : null),
  },
  snapchat: {
    label: "Snapchat",
    cta: "Add us on Snapchat",
    tile: "#FFFC00",
    glyph: "#000000",
    hosts: ["snapchat.com"],
    placeholder: "yourbusiness or snapchat.com/add/yourbusiness",
    fromHandle: (h) => (handle(h) ? `https://www.snapchat.com/add/${handle(h)}` : null),
  },
  tiktok: {
    label: "TikTok",
    cta: "Follow us on TikTok",
    tile: "#000000",
    glyph: "#FFFFFF",
    hosts: ["tiktok.com"],
    placeholder: "@yourbusiness or tiktok.com/@yourbusiness",
    fromHandle: (h) => (handle(h) ? `https://www.tiktok.com/@${handle(h)}` : null),
  },
  website: {
    label: "Website",
    cta: "Visit our website",
    tile: "#18181B",
    glyph: "#FFFFFF",
    hosts: [],
    placeholder: "https://www.yourbusiness.com",
    fromHandle: () => null,
  },
};

export function isSocialPlatform(v: unknown): v is SocialPlatform {
  return typeof v === "string" && (SOCIAL_PLATFORMS as readonly string[]).includes(v);
}

const hostMatches = (host: string, allowed: readonly string[]) =>
  allowed.some((a) => host === a || host.endsWith(`.${a}`));

/** A public website host: a real domain name, not localhost or an IP address. */
function isPublicWebsiteHost(host: string): boolean {
  if (!host.includes(".")) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[")) return false;
  if (host === "localhost" || /\.(localhost|local|internal|lan|home|corp)$/.test(host))
    return false;
  return /^[a-z0-9.-]+$/.test(host) && /[a-z]{2,}$/.test(host);
}

export type SocialLinkResult = { ok: true; url: string } | { ok: false; error: string };

/**
 * A social link from a full URL or a bare handle / number. The result is a
 * canonical https URL on the platform's own domain, or an error.
 */
export function normalizeSocialLink(platform: SocialPlatform, input: string): SocialLinkResult {
  const info = SOCIAL_PLATFORM_INFO[platform];
  const raw = String(input ?? "").trim();
  if (!raw) return { ok: false, error: "Enter a link or handle." };

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) || /^[^\s@/]+\.[a-z]{2,}(\/|$)/i.test(raw);
  if (!looksLikeUrl) {
    const built = info.fromHandle(raw);
    if (built) return { ok: true, url: built };
    return {
      ok: false,
      error:
        platform === "website"
          ? "Enter the full website address, e.g. https://www.example.com."
          : platform === "whatsapp"
            ? "Enter a WhatsApp number with country code, or a wa.me link."
            : `Enter a ${info.label} link or handle.`,
    };
  }

  const parsed = parseHttpsUrl(raw, 500);
  if (!parsed.ok) return { ok: false, error: parsed.reason };
  const url = parsed.url;
  const host = url.hostname.toLowerCase();
  if (platform === "website") {
    if (!isPublicWebsiteHost(host)) return { ok: false, error: "Use your public website address." };
  } else if (!hostMatches(host, info.hosts)) {
    return { ok: false, error: `This is not a ${info.label} link.` };
  }
  url.hash = "";
  if (
    platform === "youtube" &&
    /^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)\/?$/.test(url.pathname)
  ) {
    // Channel links open the subscribe prompt.
    url.searchParams.set("sub_confirmation", "1");
  }
  return { ok: true, url: url.toString() };
}

export interface SocialLink {
  platform: SocialPlatform;
  url: string;
}

/**
 * Cleans stored / submitted social links: known platforms only, one per
 * platform, valid URLs, in display order.
 */
export function sanitizeSocialLinks(value: unknown): SocialLink[] {
  const list = Array.isArray(value) ? value : [];
  const byPlatform = new Map<SocialPlatform, string>();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const platform = (item as any).platform;
    if (!isSocialPlatform(platform) || byPlatform.has(platform)) continue;
    const r = normalizeSocialLink(platform, String((item as any).url ?? ""));
    if (r.ok) byPlatform.set(platform, r.url);
  }
  return SOCIAL_PLATFORMS.filter((p) => byPlatform.has(p)).map((p) => ({
    platform: p,
    url: byPlatform.get(p)!,
  }));
}

/** A social_opened event may only name a platform this business actually shows. */
export function isShownPlatform(links: readonly SocialLink[], platform: unknown): boolean {
  return isSocialPlatform(platform) && links.some((l) => l.platform === platform);
}

/** Business services: trimmed, unique, non-empty strings, at most 30. */
export function sanitizeServices(value: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of Array.isArray(value) ? value : []) {
    const v = String(s ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
    if (out.length >= SERVICES_MAX) break;
  }
  return out;
}

/** Logo: an https URL, or a PNG/JPEG/WebP data URL within the size cap. */
export function validateLogoUrl(
  value: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
  const v = String(value ?? "").trim();
  if (!v) return { ok: true, value: null };
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) {
    return v.length <= LOGO_DATA_URL_MAX
      ? { ok: true, value: v }
      : { ok: false, error: "The logo is too large. Use an image under about 240 KB." };
  }
  const parsed = parseHttpsUrl(v, 1000);
  if (!parsed.ok)
    return { ok: false, error: "The logo must be an https image link or an uploaded image." };
  return { ok: true, value: parsed.url.toString() };
}

// ─── AI drafting ────────────────────────────────────────────────────────────

/** Wording guidance per rating. It changes tone only, never the flow or the link. */
export function sentimentRule(rating: number): string {
  if (rating <= 2) {
    return "The customer was unhappy. Write an honest, polite, negative review. No praise, no thanks, no recommendation.";
  }
  if (rating === 3)
    return "The customer had a mixed experience. Write a balanced review with both sides.";
  if (rating === 4) return "The customer was happy. Write a positive review without overselling.";
  return "The customer was very happy. Write a very positive review without exaggeration.";
}

const LANGUAGE_RULE: Record<ReviewLanguage, string> = {
  en: "Write in English.",
  hi: "Write in Hindi using Devanagari script.",
  mr: "Write in Marathi using Devanagari script.",
  hinglish:
    "Write in Hinglish: Hindi written in Roman (English) letters, mixed naturally with English words.",
};

export interface DraftBusinessContext {
  name: string;
  category?: string | null;
  description?: string | null;
  services?: string[];
}

export function buildDraftPrompt(input: {
  business: DraftBusinessContext;
  rating: number;
  language: ReviewLanguage;
  feedback: string;
  count?: number;
}): { system: string; prompt: string } {
  const count = input.count ?? 3;
  const b = input.business;
  const system = [
    "You help a customer put THEIR OWN experience into a short Google review.",
    "Rules:",
    `- ${LANGUAGE_RULE[input.language]}`,
    `- ${sentimentRule(input.rating)}`,
    "- Use only facts the customer stated. Never invent details, staff names, prices, services or outcomes.",
    "- If the customer gave no details, write very short, neutral lines that match the rating.",
    "- First person, natural, like a real customer. No marketing language.",
    "- No hashtags, emojis, links, email addresses or phone numbers.",
    "- Mention the business name at most once.",
    `- Each review: 1 to 4 sentences and at most ${REVIEW_TEXT_MAX} characters.`,
    `- Write ${count} drafts that differ in structure, not just in a few words.`,
    `- Output JSON only: {"drafts":["...","...","..."]}`,
  ].join("\n");
  const prompt = [
    `Business: ${b.name}`,
    b.category ? `Category: ${b.category}` : "",
    b.description
      ? `About the business (context only, not the customer's words): ${b.description.slice(0, 400)}`
      : "",
    b.services && b.services.length
      ? `Services offered: ${b.services.slice(0, 15).join(", ")}`
      : "",
    `Customer rating: ${input.rating} out of 5 stars`,
    `Customer's own words: ${input.feedback.trim() ? input.feedback.trim() : "(the customer wrote nothing)"}`,
  ]
    .filter(Boolean)
    .join("\n");
  return { system, prompt };
}

export type TransformMode = "translate" | "shorten" | "expand";

export function buildTransformPrompt(input: {
  mode: TransformMode;
  text: string;
  language: ReviewLanguage;
  count?: number;
}): { system: string; prompt: string } {
  const count = input.count ?? 2;
  const task =
    input.mode === "translate"
      ? LANGUAGE_RULE[input.language].replace("Write", "Translate the review")
      : input.mode === "shorten"
        ? "Make the review shorter (about half the length). Keep the same language."
        : "Make the review a little more complete and natural, using ONLY what it already says. Keep the same language.";
  const system = [
    "You edit a customer's Google review.",
    `- ${task}`,
    "- Keep the meaning and the sentiment exactly. Add no new facts, praise or complaints.",
    "- No hashtags, emojis, links, email addresses or phone numbers.",
    `- At most ${REVIEW_TEXT_MAX} characters per version.`,
    `- Give ${count} versions. Output JSON only: {"drafts":["...","..."]}`,
  ].join("\n");
  return { system, prompt: `Review:\n${input.text.trim()}` };
}

const URL_RE = /(https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(com|in|net|org|co|io|app|me)\b/i;
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
const PHONE_RE = /(\+?\d[\d\s-]{8,}\d)/;
const HASHTAG_RE = /(^|\s)#[\p{L}\p{N}_]+/u;
/** Strong praise that must not appear in a 1–2 star review. */
const SUPERLATIVE_RE =
  /\b(excellent|amazing|awesome|outstanding|fantastic|wonderful|superb|perfect|best|brilliant|incredible|exceptional|highly recommend(ed)?|must visit|loved it|love this|great experience|five stars|5 stars|bahut (accha|achha|badhiya)|zabardast|ekdum mast)\b|बेहतरीन|शानदार|सर्वश्रेष्ठ|उत्कृष्ट|अप्रतिम|लाजवाब/i;

/** Cuts text to `max` characters at a sentence or word boundary. */
function trimTo(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sentence = Math.max(
    cut.lastIndexOf(". "),
    cut.lastIndexOf("! "),
    cut.lastIndexOf("? "),
    cut.lastIndexOf("। "),
  );
  if (sentence > max * 0.5) return cut.slice(0, sentence + 1).trim();
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.5 ? cut.slice(0, space) : cut).trim();
}

/**
 * Post-filter for AI drafts. Removes anything that breaks the module's rules
 * even if the model ignored the prompt: links, emails, phone numbers,
 * hashtags, too-short lines, duplicates, and praise in a 1–2 star review.
 */
export function cleanDrafts(
  drafts: unknown,
  opts: { rating?: number | null; max?: number; count?: number } = {},
): string[] {
  const max = opts.max ?? REVIEW_TEXT_MAX;
  const count = opts.count ?? 3;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const d of Array.isArray(drafts) ? drafts : []) {
    if (typeof d !== "string") continue;
    let text = d
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^["'“”]+|["'“”]+$/g, "")
      .trim();
    text = trimTo(text, max);
    if (text.length < REVIEW_TEXT_MIN) continue;
    if (URL_RE.test(text) || EMAIL_RE.test(text) || PHONE_RE.test(text) || HASHTAG_RE.test(text))
      continue;
    if (opts.rating != null && opts.rating <= 2 && SUPERLATIVE_RE.test(text)) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= count) break;
  }
  return out;
}

/** Reads `{"drafts":[...]}` (or a bare array) from a model reply. */
export function parseDraftsReply(reply: string): unknown[] {
  const text = String(reply ?? "")
    .trim()
    .replace(/^```(?:json)?\s*|\s*```$/g, "");
  const tryParse = (s: string) => {
    try {
      return JSON.parse(s);
    } catch {
      return null;
    }
  };
  let data = tryParse(text);
  if (!data) {
    const obj = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (obj >= 0 && end > obj) data = tryParse(text.slice(obj, end + 1));
  }
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.drafts)) return data.drafts;
  return [];
}

// ─── Chips on the public page ───────────────────────────────────────────────

/** Mood-based highlight chips. The set follows the rating; the flow does not. */
export function highlightChips(rating: number): string[] {
  if (rating <= 2) {
    return [
      "Long waiting time",
      "Staff was not helpful",
      "Not clean",
      "Too expensive",
      "Issue not solved",
      "Poor communication",
    ];
  }
  if (rating === 3) {
    return [
      "Okay experience",
      "Some waiting",
      "Good staff",
      "Could be better",
      "Average value",
      "Clean place",
    ];
  }
  return [
    "Friendly staff",
    "On time",
    "Clean and hygienic",
    "Good value",
    "Explained clearly",
    "Quick service",
  ];
}
