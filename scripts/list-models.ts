import { config } from "../src/config";

const MODEL_ENDPOINTS = {
  groq: "https://api.groq.com/openai/v1/models",
  gemini: "https://generativelanguage.googleapis.com/v1beta/models",
  openrouter: "https://openrouter.ai/api/v1/models",
} as const;

function readModelIds(provider: keyof typeof MODEL_ENDPOINTS, payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const data = payload as { data?: unknown; models?: unknown };
  if (provider === "gemini") {
    if (!Array.isArray(data.models)) return [];
    return data.models
      .filter((model): model is { name: string } => Boolean(model && typeof model === "object" && "name" in model && typeof model.name === "string"))
      .map((model) => model.name.replace(/^models\//, ""));
  }
  if (!Array.isArray(data.data)) return [];
  return data.data
    .filter((model): model is { id: string } => Boolean(model && typeof model === "object" && "id" in model && typeof model.id === "string"))
    .map((model) => model.id);
}

async function main(): Promise<void> {
  const provider = config.llmProvider();
  if (provider === "mock") {
    console.error("Model listing is not supported for mock.");
    process.exitCode = 1;
    return;
  }

  const apiKey = config.llmApiKey();
  if (!apiKey) {
    console.error(`No API key is set for ${provider} or LLM_API_KEY.`);
    process.exitCode = 1;
    return;
  }

  let response: Response;
  try {
    const headers: Record<string, string> =
      provider === "gemini" ? { "x-goog-api-key": apiKey } : { Authorization: `Bearer ${apiKey}` };
    response = await fetch(MODEL_ENDPOINTS[provider], { headers });
  } catch {
    console.error(`Model list request failed for ${provider}.`);
    process.exitCode = 1;
    return;
  }

  if (response.status === 401 || response.status === 403) {
    console.error(`Key rejected by ${provider}.`);
    process.exitCode = 1;
    return;
  }
  if (!response.ok) {
    console.error(`Model list request failed for ${provider}: HTTP ${response.status}.`);
    process.exitCode = 1;
    return;
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    console.error(`Model list response was invalid for ${provider}.`);
    process.exitCode = 1;
    return;
  }
  for (const id of readModelIds(provider, payload)) console.log(id);
}

void main().catch(() => {
  console.error("Model listing failed.");
  process.exitCode = 1;
});
