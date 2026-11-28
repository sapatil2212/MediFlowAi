/**
 * gemini.ts — SERVER ONLY. Compatibility names for the app's AI client.
 *
 * Existing features call `geminiGenerate` / `geminiUserMessage` / `hasGeminiKey`.
 * They now run on the shared provider chain in ai-client.ts (Anthropic first,
 * then Gemini), so every AI feature follows the same order.
 */
import { AiError, aiGenerate, aiUserMessage, hasAiKey, type AiRequest } from "./ai-client";

export { GEMINI_MODELS } from "./ai-client";
export type GeminiRequest = AiRequest;
export { AiError as GeminiError };

/** True when any AI provider key is configured. */
export function hasGeminiKey(): boolean {
  return hasAiKey();
}

/** Runs the request on the provider chain and returns the reply text and model. */
export async function geminiGenerate(req: GeminiRequest): Promise<{ text: string; model: string }> {
  const r = await aiGenerate(req);
  return { text: r.text, model: `${r.provider}:${r.model}` };
}

/** A message staff can act on, for an error thrown by `geminiGenerate`. */
export function geminiUserMessage(err: unknown, fallback: string): string {
  return aiUserMessage(err, fallback);
}
