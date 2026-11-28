// @vitest-environment node
//
// Provider order: Anthropic first, then Gemini. fetch is mocked; no real AI call.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetAiModelCacheForTests, aiGenerate, rankAnthropicModels } from "./ai-client";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  __resetAiModelCacheForTests();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-anthropic");
  vi.stubEnv("GEMINI_API_KEY", "test-gemini");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const urlOf = (call: unknown[]) => String(call[0]);

describe("aiGenerate", () => {
  it("uses Anthropic's fastest model first", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("/models?")
        ? json({
            data: [
              { id: "claude-sonnet-4-5" },
              { id: "claude-haiku-4-5" },
              { id: "claude-opus-4-1" },
            ],
          })
        : json({
            content: [{ type: "text", text: "hello" }],
            usage: { input_tokens: 3, output_tokens: 2 },
          }),
    );
    const r = await aiGenerate({ prompt: "hi" });
    expect(r).toMatchObject({
      provider: "anthropic",
      model: "claude-haiku-4-5",
      text: "hello",
      tokensUsed: 5,
    });
    expect(fetchMock.mock.calls.some((c) => urlOf(c).includes("googleapis"))).toBe(false);
  });

  it("falls back to Gemini when Anthropic rejects the key", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("anthropic.com/v1/models")) return json({ data: [] });
      if (url.includes("anthropic.com"))
        return json({ error: { message: "invalid x-api-key" } }, 401);
      return json({ candidates: [{ content: { parts: [{ text: "from gemini" }] } }] });
    });
    const r = await aiGenerate({ prompt: "hi" });
    expect(r).toMatchObject({ provider: "gemini", text: "from gemini" });
  });

  it("goes straight to Gemini when no Anthropic key is set", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    fetchMock.mockResolvedValue(json({ candidates: [{ content: { parts: [{ text: "g" }] } }] }));
    const r = await aiGenerate({ prompt: "hi" });
    expect(r.provider).toBe("gemini");
    expect(fetchMock.mock.calls.every((c) => urlOf(c).includes("googleapis"))).toBe(true);
  });

  it("never calls OpenRouter and fails clearly when both providers fail", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("/models?") ? json({ data: [] }) : json({ error: { message: "busy" } }, 429),
    );
    await expect(aiGenerate({ prompt: "hi" })).rejects.toMatchObject({ status: 429 });
    expect(fetchMock.mock.calls.some((c) => urlOf(c).includes("openrouter"))).toBe(false);
  });

  it("ranks Haiku before Sonnet and ignores other families", () => {
    expect(
      rankAnthropicModels([
        "claude-opus-4-1",
        "claude-sonnet-4-5",
        "claude-haiku-4-5",
        "claude-haiku-3-5",
      ]),
    ).toEqual(["claude-haiku-4-5", "claude-haiku-3-5", "claude-sonnet-4-5"]);
  });
});
