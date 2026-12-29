/**
 * ai-client.ts — SERVER ONLY. The single AI client of the app.
 *
 * Provider order (keys from the environment, never sent to the browser):
 *   1. Anthropic (ANTHROPIC_API_KEY)
 *   2. Google Gemini (GEMINI_API_KEY)
 * There is no third provider. A provider is skipped when its key is missing or
 * rejected; within a provider the next model is tried when one is unavailable,
 * rate-limited, slow or returns nothing.
 *
 * "Auto-adjusting" models: Anthropic's Models API is asked which models the key
 * can use and the fastest family is tried first (Haiku, then Sonnet), cached
 * for an hour, with a static fallback list. Each attempt has a short timeout so
 * a slow model hands over quickly instead of making the user wait.
 */

export class AiError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
    readonly provider: "anthropic" | "gemini" | null = null,
  ) {
    super(message);
    this.name = "AiError";
  }
}

export interface AiRequest {
  /** System instruction (role / output rules). */
  system?: string;
  prompt: string;
  /** Ask for a JSON object. */
  json?: boolean;
  maxOutputTokens?: number;
  temperature?: number;
  /** Log label, e.g. "AI Assist". */
  tag?: string;
  /** Images or PDFs read along with the prompt. */
  attachments?: { mimeType: string; base64: string }[];
  /** Per-attempt timeout for slow work such as reading a document. */
  timeoutMs?: number;
}

export interface AiResult {
  text: string;
  provider: "anthropic" | "gemini";
  model: string;
  /** Input + output tokens when the provider reports them. */
  tokensUsed: number | null;
}

const env = (name: string) => String(process.env[name] ?? "").trim();
export const hasAnthropicKey = () => Boolean(env("ANTHROPIC_API_KEY"));
export const hasGeminiOnlyKey = () => Boolean(env("GEMINI_API_KEY"));
/** True when at least one AI provider is configured. */
export const hasAiKey = () => hasAnthropicKey() || hasGeminiOnlyKey();

/** Per-attempt timeout: short so a slow model hands over to the next quickly. */
const ATTEMPT_TIMEOUT_MS = Number(process.env.AI_ATTEMPT_TIMEOUT_MS) || 25_000;

async function fetchWithTimeout(url: string, init: RequestInit, ms = ATTEMPT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ─── Anthropic ──────────────────────────────────────────────────────────────

const ANTHROPIC_BASE = "https://api.anthropic.com/v1";
const ANTHROPIC_VERSION = "2023-06-01";
/** Used when the Models API cannot be read. Fastest first. */
const ANTHROPIC_FALLBACK_MODELS = ["claude-haiku-4-5", "claude-sonnet-4-5"];
const MODEL_CACHE_MS = 60 * 60_000;
let anthropicModelCache: { at: number; models: string[] } | null = null;

/** Orders Anthropic model ids fastest-first: Haiku, then Sonnet; newest first within a family. */
export function rankAnthropicModels(ids: string[]): string[] {
  const family = (id: string) => (/haiku/i.test(id) ? 0 : /sonnet/i.test(id) ? 1 : 9);
  return ids
    .filter((id) => family(id) < 9)
    .sort((a, b) => family(a) - family(b) || b.localeCompare(a, "en", { numeric: true }))
    .slice(0, 3);
}

async function anthropicModels(key: string): Promise<string[]> {
  if (anthropicModelCache && Date.now() - anthropicModelCache.at < MODEL_CACHE_MS) {
    return anthropicModelCache.models;
  }
  let models = ANTHROPIC_FALLBACK_MODELS;
  try {
    const res = await fetchWithTimeout(
      `${ANTHROPIC_BASE}/models?limit=100`,
      { headers: { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION } },
      8_000,
    );
    if (res.ok) {
      const data: any = await res.json().catch(() => null);
      const ranked = rankAnthropicModels(
        (data?.data ?? []).map((m: any) => String(m?.id ?? "")).filter(Boolean),
      );
      if (ranked.length > 0) models = ranked;
    }
  } catch {
    /* keep the fallback list */
  }
  anthropicModelCache = { at: Date.now(), models };
  return models;
}

function anthropicContent(req: AiRequest) {
  if (!req.attachments?.length) return req.prompt;
  return [
    ...req.attachments.map((file) => ({
      type: file.mimeType === "application/pdf" ? "document" : "image",
      source: { type: "base64", media_type: file.mimeType, data: file.base64 },
    })),
    { type: "text", text: req.prompt },
  ];
}

async function tryAnthropic(req: AiRequest, tag: string): Promise<AiResult | AiError> {
  const key = env("ANTHROPIC_API_KEY");
  if (!key) return new AiError("ANTHROPIC_API_KEY is not configured.", 401, "anthropic");
  let last: AiError = new AiError("Anthropic is not available right now.", null, "anthropic");
  const system = [req.system, req.json ? "Reply with one JSON object only, no prose." : ""]
    .filter(Boolean)
    .join("\n\n");
  for (const model of await anthropicModels(key)) {
    try {
      const res = await fetchWithTimeout(
        `${ANTHROPIC_BASE}/messages`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": key,
            "anthropic-version": ANTHROPIC_VERSION,
          },
          body: JSON.stringify({
            model,
            max_tokens: req.maxOutputTokens ?? 2048,
            temperature: req.temperature ?? 0.4,
            ...(system ? { system } : {}),
            messages: [{ role: "user", content: anthropicContent(req) }],
          }),
        },
        req.timeoutMs,
      );
      const data: any = await res.json().catch(() => null);
      if (!res.ok) {
        const message = String(data?.error?.message || res.statusText || "Anthropic error");
        last = new AiError(message, res.status, "anthropic");
        console.warn(
          `[${tag}] anthropic ${model} returned ${res.status}: ${message.slice(0, 160)}`,
        );
        // A bad key / no credit fails the same on every model: go to the next provider.
        if (res.status === 401 || res.status === 403) return last;
        if (res.status === 400 && /credit|billing|balance/i.test(message)) return last;
        if (res.status === 404) anthropicModelCache = null; // model gone: re-list next time
        continue;
      }
      const text = (data?.content ?? [])
        .map((p: any) => (p?.type === "text" ? String(p.text ?? "") : ""))
        .join("")
        .trim();
      if (!text) {
        last = new AiError("Anthropic returned an empty reply.", 502, "anthropic");
        continue;
      }
      const usage = data?.usage;
      return {
        text,
        provider: "anthropic",
        model,
        tokensUsed:
          usage && (usage.input_tokens != null || usage.output_tokens != null)
            ? Number(usage.input_tokens || 0) + Number(usage.output_tokens || 0)
            : null,
      };
    } catch (err: any) {
      last = new AiError(
        err?.name === "AbortError" ? "Anthropic timed out." : String(err?.message || err),
        null,
        "anthropic",
      );
      console.warn(`[${tag}] anthropic ${model} failed: ${last.message.slice(0, 160)}`);
    }
  }
  return last;
}

// ─── Gemini ─────────────────────────────────────────────────────────────────

export const GEMINI_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.5-flash",
  "gemini-flash-latest",
] as const;
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
/** Extra output budget for the model's internal thinking (it counts against maxOutputTokens). */
const THINKING_HEADROOM = 2048;

function thinkingConfigFor(model: string): Record<string, unknown> | null {
  if (model.startsWith("gemini-3")) return { thinkingLevel: "low" };
  if (model.startsWith("gemini-2.5")) return { thinkingBudget: 0 };
  return null;
}

async function tryGemini(req: AiRequest, tag: string): Promise<AiResult | AiError> {
  const key = env("GEMINI_API_KEY");
  if (!key) return new AiError("GEMINI_API_KEY is not configured.", 401, "gemini");
  let last: AiError = new AiError("Gemini is not available right now.", null, "gemini");
  for (const model of GEMINI_MODELS) {
    const thinkingConfig = thinkingConfigFor(model);
    const generationConfig: Record<string, unknown> = {
      maxOutputTokens: (req.maxOutputTokens ?? 2048) + (thinkingConfig ? THINKING_HEADROOM : 0),
      temperature: req.temperature ?? 0.4,
    };
    if (req.json) generationConfig.responseMimeType = "application/json";
    if (thinkingConfig) generationConfig.thinkingConfig = thinkingConfig;
    const body: Record<string, unknown> = {
      contents: [
        {
          role: "user",
          parts: [
            ...(req.attachments ?? []).map((file) => ({
              inline_data: { mime_type: file.mimeType, data: file.base64 },
            })),
            { text: req.prompt },
          ],
        },
      ],
      generationConfig,
    };
    if (req.system) body.systemInstruction = { parts: [{ text: req.system }] };
    try {
      const res = await fetchWithTimeout(
        `${GEMINI_BASE}/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify(body),
        },
        req.timeoutMs,
      );
      const data: any = await res.json().catch(() => null);
      if (!res.ok) {
        const message = String(data?.error?.message || res.statusText || "Gemini error");
        last = new AiError(message, res.status, "gemini");
        console.warn(`[${tag}] gemini ${model} returned ${res.status}: ${message.slice(0, 160)}`);
        if (res.status === 400 || res.status === 401 || res.status === 403) return last;
        continue;
      }
      if (data?.promptFeedback?.blockReason) {
        return new AiError(
          `Request blocked by Gemini (${data.promptFeedback.blockReason}).`,
          400,
          "gemini",
        );
      }
      const text = (data?.candidates?.[0]?.content?.parts ?? [])
        .map((p: any) => (typeof p?.text === "string" ? p.text : ""))
        .join("")
        .trim();
      if (!text) {
        last = new AiError("Gemini returned an empty reply.", 502, "gemini");
        continue;
      }
      const tokens = Number(data?.usageMetadata?.totalTokenCount);
      return {
        text,
        provider: "gemini",
        model,
        tokensUsed: Number.isFinite(tokens) ? tokens : null,
      };
    } catch (err: any) {
      last = new AiError(
        err?.name === "AbortError" ? "Gemini timed out." : String(err?.message || err),
        null,
        "gemini",
      );
      console.warn(`[${tag}] gemini ${model} failed: ${last.message.slice(0, 160)}`);
    }
  }
  return last;
}

// ─── Public entry point ─────────────────────────────────────────────────────

/** Runs the request on Anthropic, then Gemini. Throws an AiError when both fail. */
export async function aiGenerate(req: AiRequest): Promise<AiResult> {
  const tag = req.tag ?? "AI";
  if (!hasAiKey()) {
    throw new AiError("No AI key is configured (ANTHROPIC_API_KEY or GEMINI_API_KEY).", 401);
  }
  const errors: AiError[] = [];
  if (hasAnthropicKey()) {
    const r = await tryAnthropic(req, tag);
    if (!(r instanceof AiError)) return r;
    errors.push(r);
  }
  if (hasGeminiOnlyKey()) {
    const r = await tryGemini(req, tag);
    if (!(r instanceof AiError)) return r;
    errors.push(r);
  }
  // Report the most useful failure: a quota/busy error beats a config error.
  const busy = errors.find((e) => e.status === 429);
  throw busy ?? errors[errors.length - 1] ?? new AiError("AI is not available right now.");
}

/** A message staff can act on, for an error thrown by `aiGenerate`. */
export function aiUserMessage(err: unknown, fallback: string): string {
  const status = err instanceof AiError ? err.status : null;
  const msg = String((err as any)?.message ?? "");
  if (/No AI key is configured/i.test(msg)) {
    return "AI is not set up: add ANTHROPIC_API_KEY or GEMINI_API_KEY on the server.";
  }
  if (status === 429) return "The AI service is busy right now. Please try again in a minute.";
  if (status === 401 || status === 403)
    return "AI is not set up correctly: an AI API key was rejected.";
  return fallback;
}

/** Test seam: forget the cached Anthropic model list. */
export function __resetAiModelCacheForTests(): void {
  anthropicModelCache = null;
}
