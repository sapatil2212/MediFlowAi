/**
 * gemini.ts — SERVER ONLY. The single AI client of the app: Google Gemini
 * (generativelanguage.googleapis.com) with the GEMINI_API_KEY from the
 * environment. The key is sent in a header, never in the URL or to the browser.
 *
 * Models are tried in order; the next one is used when a model is unavailable,
 * rate-limited or returns nothing.
 */

export const GEMINI_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.5-flash",
  "gemini-flash-latest",
] as const;

/** Extra output budget for the model's internal thinking (it counts against maxOutputTokens). */
const THINKING_HEADROOM = 2048;

/** Thinking settings per model family: Gemini 3 uses levels, 2.5 uses a token budget. */
function thinkingConfigFor(model: string): Record<string, unknown> | null {
  if (model.startsWith("gemini-3")) return { thinkingLevel: "low" };
  if (model.startsWith("gemini-2.5")) return { thinkingBudget: 0 };
  return null;
}

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const TIMEOUT_MS = 45_000;

export class GeminiError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "GeminiError";
  }
}

export function hasGeminiKey(): boolean {
  return Boolean(String(process.env.GEMINI_API_KEY ?? "").trim());
}

export interface GeminiRequest {
  /** System instruction (role / output rules). */
  system?: string;
  prompt: string;
  /** Ask for a JSON object (responseMimeType application/json). */
  json?: boolean;
  maxOutputTokens?: number;
  temperature?: number;
  /** Log label, e.g. "AI Assist". */
  tag?: string;
}

/** Calls Gemini and returns the reply text (and which model produced it). */
export async function geminiGenerate(req: GeminiRequest): Promise<{ text: string; model: string }> {
  const key = String(process.env.GEMINI_API_KEY ?? "").trim();
  if (!key) throw new GeminiError("GEMINI_API_KEY is not configured on the server.", 401);
  const tag = req.tag ?? "Gemini";
  let lastError: GeminiError | null = null;

  for (const model of GEMINI_MODELS) {
    // These are short structured answers, so thinking is kept as low as the
    // model allows, with headroom so it cannot eat the answer's budget.
    const thinkingConfig = thinkingConfigFor(model);
    const generationConfig: Record<string, unknown> = {
      maxOutputTokens: (req.maxOutputTokens ?? 2048) + (thinkingConfig ? THINKING_HEADROOM : 0),
      temperature: req.temperature ?? 0.4,
    };
    if (req.json) generationConfig.responseMimeType = "application/json";
    if (thinkingConfig) generationConfig.thinkingConfig = thinkingConfig;

    const body: Record<string, unknown> = {
      contents: [{ role: "user", parts: [{ text: req.prompt }] }],
      generationConfig,
    };
    if (req.system) body.systemInstruction = { parts: [{ text: req.system }] };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`${API_BASE}/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const json: any = await res.json().catch(() => null);
      if (!res.ok) {
        const message = String(json?.error?.message || res.statusText || "Gemini request failed");
        lastError = new GeminiError(message, res.status);
        console.warn(`[${tag}] ${model} returned ${res.status}: ${message.slice(0, 200)}`);
        // A bad key or request fails the same way on every model.
        if (res.status === 400 || res.status === 401 || res.status === 403) throw lastError;
        continue;
      }
      if (json?.promptFeedback?.blockReason) {
        lastError = new GeminiError(
          `Request blocked by Gemini (${json.promptFeedback.blockReason}).`,
          400,
        );
        throw lastError;
      }
      const parts: any[] = json?.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .map((p) => (typeof p?.text === "string" ? p.text : ""))
        .join("")
        .trim();
      if (!text) {
        lastError = new GeminiError("Gemini returned an empty reply.", 502);
        console.warn(
          `[${tag}] ${model} returned no text (${json?.candidates?.[0]?.finishReason ?? "?"})`,
        );
        continue;
      }
      return { text, model };
    } catch (err: any) {
      if (err instanceof GeminiError && err.status && err.status < 500 && err.status !== 429) {
        throw err;
      }
      lastError =
        err instanceof GeminiError
          ? err
          : new GeminiError(
              err?.name === "AbortError" ? "Gemini timed out." : String(err?.message || err),
            );
      console.warn(`[${tag}] ${model} failed: ${lastError.message.slice(0, 200)}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError ?? new GeminiError("Gemini is not available right now.");
}

/** A message staff can act on, for an error thrown by `geminiGenerate`. */
export function geminiUserMessage(err: unknown, fallback: string): string {
  const status = err instanceof GeminiError ? err.status : null;
  const msg = String((err as any)?.message ?? "");
  if (status === 401 || /not configured/i.test(msg)) {
    return "AI is not set up: GEMINI_API_KEY is missing on the server.";
  }
  if (status === 400 && /api key/i.test(msg))
    return "AI is not set up: the Gemini API key is invalid.";
  if (status === 403) return "The Gemini API key is not allowed to use this model.";
  if (status === 429)
    return "The AI service is busy (Gemini quota reached). Please try again in a minute.";
  return fallback;
}
