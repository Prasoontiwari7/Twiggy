import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../src/config";
import { AppError } from "../src/errors";
import { createLlmClient, llmConfigured } from "../src/llm";

const request = {
  messages: [{ role: "user" as const, content: "hello" }],
};

async function rejectedByClient(): Promise<unknown> {
  try {
    await createLlmClient().complete(request);
    return undefined;
  } catch (error) {
    return error;
  }
}

function thrownByClient(): unknown {
  try {
    createLlmClient();
    return undefined;
  } catch (error) {
    return error;
  }
}

beforeEach(() => {
  vi.stubEnv("LLM_PROVIDER", "groq");
  vi.stubEnv("LLM_API_KEY", "");
  vi.stubEnv("GROQ_API_KEY", "");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("OPENROUTER_API_KEY", "");
  vi.stubEnv("LLM_MODEL", "");
  vi.stubEnv("LLM_BASE_URL", "");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("LLM provider configuration", () => {
  it("warns about a provider key prefix mismatch without revealing key text", () => {
    vi.stubEnv("GROQ_API_KEY", "AIza_test_marker");
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    config.llmApiKey();

    expect(warning).toHaveBeenCalledWith("GROQ_API_KEY does not look like a groq key");
    expect(JSON.stringify(warning.mock.calls)).not.toContain("AIza_test_marker");
  });

  it("falls back to LLM_API_KEY when the selected provider key is empty", () => {
    vi.stubEnv("LLM_API_KEY", "gsk_test_fallback");
    expect(config.llmApiKey()).toBe("gsk_test_fallback");
  });

  it("returns false for an unconfigured provider and retains the Genie configuration error", () => {
    expect(llmConfigured()).toBe(false);
    expect(thrownByClient()).toMatchObject({ code: "llm_not_configured" });
  });

  it("requires an explicit model for OpenRouter", () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test_marker");

    const error = thrownByClient();
    expect(error).toMatchObject({ code: "llm_model_required" });
    expect(error instanceof Error ? error.message : "").toContain("LLM_MODEL");
  });

  it("creates an OpenRouter client with the configured model and endpoint", async () => {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test_marker");
    vi.stubEnv("LLM_MODEL", "provider/model-id");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createLlmClient();
    await client.complete(request);

    expect(client.model).toBe("provider/model-id");
    expect(fetchMock.mock.calls[0][0]).toBe("https://openrouter.ai/api/v1/chat/completions");
  });
});

describe("provider HTTP errors", () => {
  it.each([401, 403])("maps HTTP %s to llm_auth_failed without exposing key text", async (status) => {
    const keyMarker = "gsk_test_sensitive_marker";
    vi.stubEnv("GROQ_API_KEY", keyMarker);
    vi.stubEnv("LLM_MODEL", "groq-test-model");
    const fetchMock = vi.fn().mockResolvedValue(new Response(`rejected ${keyMarker}`, { status }));
    vi.stubGlobal("fetch", fetchMock);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const error = await rejectedByClient();

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      code: "llm_auth_failed",
      message: "The provider rejected the API key. Check the key for groq in .env.",
    });
    expect(error instanceof Error ? error.message : "").not.toContain(keyMarker);
    expect(JSON.stringify(log.mock.calls)).not.toContain(keyMarker);
  });

  it("maps HTTP 404 to llm_model_not_found without exposing response text", async () => {
    const keyMarker = "gsk_test_sensitive_marker";
    vi.stubEnv("GROQ_API_KEY", keyMarker);
    vi.stubEnv("LLM_MODEL", "groq-test-model");
    const fetchMock = vi.fn().mockResolvedValue(new Response(`missing ${keyMarker}`, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const error = await rejectedByClient();

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      code: "llm_model_not_found",
      message: "Model groq-test-model is not available for groq. Set LLM_MODEL in .env or run npm run models.",
    });
    expect(error instanceof Error ? error.message : "").not.toContain(keyMarker);
    expect(JSON.stringify(log.mock.calls)).not.toContain(keyMarker);
  });
});
