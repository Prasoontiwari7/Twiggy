/**
 * LLM client. Gemini, Groq and OpenRouter expose OpenAI-compatible chat
 * completions with streaming and tool calling. The API key is read from the
 * environment and never leaves the server.
 *
 * LLM_PROVIDER=mock selects a deterministic rule-based policy that needs no
 * network. It exists to smoke-test the agent loop, tests and eval harness; it
 * is not a stand-in for model quality.
 */
import { config, type LlmProvider } from "./config";
import { AppError } from "./errors";

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface ToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface Usage {
  promptTokens: number;
  completionTokens: number;
}

export interface LlmRequest {
  messages: ChatMessage[];
  tools?: ToolSpec[];
  onTextDelta?: (delta: string) => void;
  signal?: AbortSignal;
}

export interface LlmResult {
  text: string;
  toolCalls: ToolCall[];
  usage: Usage;
}

export interface LlmClient {
  provider: string;
  model: string;
  complete(req: LlmRequest): Promise<LlmResult>;
}

interface ProviderDefaults {
  baseUrl: string;
  model?: string;
  /** USD per 1M tokens (list price of the paid tier; free tiers cost 0). */
  priceIn: number;
  priceOut: number;
}

const PROVIDERS: Record<Exclude<LlmProvider, "mock">, ProviderDefaults> = {
  groq: { baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", priceIn: 0.59, priceOut: 0.79 },
  gemini: {
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
    priceIn: 0.3,
    priceOut: 2.5,
  },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", priceIn: 0, priceOut: 0 },
};
const MOCK_PROVIDER: ProviderDefaults = { baseUrl: "", model: "mock-policy", priceIn: 0, priceOut: 0 };

export function llmConfigured(): boolean {
  const provider = config.llmProvider();
  return provider === "mock" || config.llmApiKey() !== "";
}

export function llmPricing(): { provider: string; model: string; priceIn: number; priceOut: number } {
  const provider = config.llmProvider();
  const d = provider === "mock" ? MOCK_PROVIDER : PROVIDERS[provider];
  return {
    provider,
    model: config.llmModel() || d.model || "",
    priceIn: config.llmPriceInPerM() ?? d.priceIn,
    priceOut: config.llmPriceOutPerM() ?? d.priceOut,
  };
}

export function createLlmClient(): LlmClient {
  const provider = config.llmProvider();
  if (provider === "mock") return createMockLlm();
  const defaults = PROVIDERS[provider];
  const apiKey = config.llmApiKey();
  if (!apiKey) throw new AppError(503, "llm_not_configured", `No API key is set for ${provider} or LLM_API_KEY.`);
  const configuredModel = config.llmModel();
  if (provider === "openrouter" && !configuredModel) {
    throw new AppError(503, "llm_model_required", "LLM_MODEL must be set in .env for OpenRouter. Choose a model id from npm run models.");
  }
  const baseUrl = (config.llmBaseUrl() || defaults.baseUrl).replace(/\/$/, "");
  const model = configuredModel || defaults.model;
  if (!model) throw new AppError(503, "llm_model_required", "Set LLM_MODEL in .env.");

  return {
    provider,
    model,
    async complete(req: LlmRequest): Promise<LlmResult> {
      const body: Record<string, unknown> = {
        model,
        messages: req.messages,
        temperature: 0,
        stream: true,
        stream_options: { include_usage: true },
      };
      if (req.tools && req.tools.length > 0) {
        body.tools = req.tools;
        body.tool_choice = "auto";
      }
      if (provider === "groq") body.seed = 42;

      const res = await fetchWithRetry(`${baseUrl}/chat/completions`, apiKey, body, provider, model, req.signal);
      return readStream(res, req.onTextDelta);
    },
  };
}

async function fetchWithRetry(
  url: string,
  apiKey: string,
  body: unknown,
  provider: Exclude<LlmProvider, "mock">,
  model: string,
  signal?: AbortSignal,
): Promise<Response> {
  const retryable = new Set([429, 500, 502, 503, 504]);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal,
    });
    if (res.ok && res.body) return res;
    if (retryable.has(res.status) && attempt < 4) {
      const retryAfter = Number(res.headers.get("retry-after"));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt;
      await res.body?.cancel().catch(() => undefined);
      await new Promise((r) => setTimeout(r, Math.min(waitMs, 30_000)));
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      throw new AppError(502, "llm_auth_failed", `The provider rejected the API key. Check the key for ${provider} in .env.`);
    }
    if (res.status === 404) {
      throw new AppError(
        502,
        "llm_model_not_found",
        `Model ${model} is not available for ${provider}. Set LLM_MODEL in .env or run npm run models.`,
      );
    }
    throw new AppError(502, "llm_error", `The language model provider returned HTTP ${res.status}.`);
  }
}

interface StreamChunk {
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
    };
  }>;
}

async function readStream(res: Response, onTextDelta?: (d: string) => void): Promise<LlmResult> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  const calls: Array<{ id: string; name: string; args: string }> = [];
  const usage: Usage = { promptTokens: 0, completionTokens: 0 };

  const handle = (chunk: StreamChunk) => {
    if (chunk.usage) {
      usage.promptTokens = chunk.usage.prompt_tokens ?? usage.promptTokens;
      usage.completionTokens = chunk.usage.completion_tokens ?? usage.completionTokens;
    }
    const delta = chunk.choices?.[0]?.delta;
    if (!delta) return;
    if (typeof delta.content === "string" && delta.content.length > 0) {
      text += delta.content;
      onTextDelta?.(delta.content);
    }
    for (const tc of delta.tool_calls ?? []) {
      const startsNew = Boolean(tc.function?.name);
      let call: { id: string; name: string; args: string } | undefined;
      if (tc.index !== undefined && calls[tc.index] && !(startsNew && calls[tc.index].name)) {
        call = calls[tc.index]; // continuation of an existing call
      } else if (startsNew || calls.length === 0) {
        // A named chunk starts a new call (some Gemini replies reuse index 0 for parallel calls).
        call = { id: "", name: "", args: "" };
        calls.push(call);
      } else {
        call = calls[calls.length - 1];
      }
      if (tc.id && !call.id) call.id = tc.id;
      if (tc.function?.name) call.name = tc.function.name;
      if (tc.function?.arguments) call.args += tc.function.arguments;
    }
  };

  const flushLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    try {
      handle(JSON.parse(payload) as StreamChunk);
    } catch {
      /* ignore malformed keep-alive fragments */
    }
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      flushLine(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  }
  flushLine(buffer);

  const toolCalls: ToolCall[] = calls
    .filter((c) => c.name)
    .map((c, i) => ({
      id: c.id || `call_${Date.now().toString(36)}_${i}`,
      type: "function" as const,
      function: { name: c.name, arguments: c.args || "{}" },
    }));
  return { text, toolCalls, usage };
}

/* ------------------------------ Mock provider --------------------------- */

const estimateTokens = (s: string) => Math.ceil(s.length / 4);

function createMockLlm(): LlmClient {
  return {
    provider: "mock",
    model: "mock-policy",
    async complete(req: LlmRequest): Promise<LlmResult> {
      const out = mockPolicy(req.messages);
      if (out.text) {
        for (let i = 0; i < out.text.length; i += 24) req.onTextDelta?.(out.text.slice(i, i + 24));
      }
      const promptTokens = estimateTokens(req.messages.map((m) => m.content ?? "").join(""));
      return { ...out, usage: { promptTokens, completionTokens: estimateTokens(out.text + JSON.stringify(out.toolCalls)) } };
    },
  };
}

const call = (name: string, args: Record<string, unknown>): ToolCall => ({
  id: `mock_${name}_${Math.random().toString(36).slice(2, 8)}`,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});

const PHRASES = ["egg fried rice", "prawn curry", "paneer biryani", "chicken biryani", "biryani", "prawn", "paneer", "dosa"];
const CUISINES: Record<string, string> = { chinese: "Chinese", dessert: "Desserts", seafood: "Seafood" };
const GENERIC = ["lunch", "dinner", "jain", "food", "vegetarian", "spicy", "meal", "breakfast", "snack"];
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };

function mockPolicy(messages: ChatMessage[]): { text: string; toolCalls: ToolCall[] } {
  const system = messages[0]?.content ?? "";
  const lastUserIdx = messages.map((m) => m.role).lastIndexOf("user");
  const userText = (messages[lastUserIdx]?.content ?? "").toLowerCase();
  const results = messages
    .slice(lastUserIdx + 1)
    .filter((m) => m.role === "tool")
    .map((m) => JSON.parse(m.content ?? "{}") as { tool: string; isError: boolean; data: Record<string, any> });
  const profile = JSON.parse(/PROFILE_JSON: (\{.*\})/.exec(system)?.[1] ?? "{}") as { city?: string };

  if (results.length === 0) {
    const pending = /PENDING_PREVIEW: confirmationId=([0-9a-f-]{36})/.exec(system)?.[1];
    if (pending && /\b(yes|confirm|go ahead|place it)\b/.test(userText)) {
      return { text: "", toolCalls: [call("place_order", { confirmationId: pending })] };
    }
    const phrase = PHRASES.find((p) => userText.includes(p));
    const cuisineKey = Object.keys(CUISINES).find((c) => userText.includes(c));
    const restaurantName = /from ([a-z]+ [a-z]+ \d+)/.exec(userText)?.[1];
    const generic = GENERIC.some((g) => userText.includes(g));
    if (!phrase && !cuisineKey && !restaurantName && !generic) {
      return { text: "Happy to help! What would you like to eat, and roughly how many people is it for?", toolCalls: [] };
    }
    const under = /under (\d+)/.exec(userText)?.[1];
    const args: Record<string, unknown> = { limit: 10 };
    if (profile.city) args.city = profile.city;
    if (restaurantName) args.query = restaurantName;
    else if (phrase) args.query = phrase;
    if (cuisineKey) args.cuisine = CUISINES[cuisineKey];
    if (under) args.maxPrice = Number(under);
    else args.minPrice = 0;
    return { text: "", toolCalls: [call("search_restaurants", args)] };
  }

  const last = results[results.length - 1];
  if (last.tool === "search_restaurants") {
    const searchResults = results.filter((result) => result.tool === "search_restaurants");
    const phrase = PHRASES.find((p) => userText.includes(p));
    const broaderQuery = phrase?.split(/\s+/).slice(0, -1).join(" ");
    if ((last.data?.restaurants ?? []).length === 0 && searchResults.length === 1 && broaderQuery) {
      const under = /under (\d+)/.exec(userText)?.[1];
      const args: Record<string, unknown> = { limit: 10, city: profile.city, query: broaderQuery };
      if (under) args.maxPrice = Number(under);
      else args.minPrice = 0;
      return { text: "", toolCalls: [call("search_restaurants", args)] };
    }

    const under = /under (\d+)/.exec(userText)?.[1];
    const pick = (last.data?.restaurants ?? [])
      .filter((r: any) => r.isOpen)
      .flatMap((r: any) => r.matchingDishes as any[])
      .find((d: any) => d.allowedForUser && (!under || d.price <= Number(under)));
    if (!pick) {
      return {
        text: "I couldn't find an option that is safe for your diet and allergens at that budget. Would you like me to look at a different cuisine?",
        toolCalls: [],
      };
    }
    const qtyText = userText.replace(/under \d+/g, " ").replace(/\d+\s*min\w*/g, " ");
    const numeric = /\b(\d+)\b/.exec(qtyText)?.[1];
    const word = Object.keys(NUMBER_WORDS).find((w) => new RegExp(`\\b${w}\\b`).test(qtyText));
    const qty = numeric ? Math.min(Number(numeric), 20) : word ? NUMBER_WORDS[word] : 1;
    return { text: "", toolCalls: [call("add_to_cart", { dishId: pick.id, qty })] };
  }
  if (last.tool === "add_to_cart") {
    if (last.isError) return { text: "That dish can't be ordered for your profile. Would you like an alternative?", toolCalls: [] };
    return { text: "", toolCalls: [call("preview_order", {})] };
  }
  if (last.tool === "preview_order") {
    if (last.isError) return { text: "I couldn't prepare that order. Shall I try something else?", toolCalls: [] };
    const d = last.data;
    const high = d.requiresHighValueConfirmation
      ? ` This is above ₹${d.highValueThreshold}; do you approve that amount?`
      : "";
    const broadenedSearch = results.filter((result) => result.tool === "search_restaurants").length > 1;
    const alternative = broadenedSearch
      ? `I couldn't find ${PHRASES.find((p) => userText.includes(p)) ?? "that exact dish"}, but found ${d.items
          .map((item: any) => `${item.qty} × ${item.name}`)
          .join(", ")} at ${d.restaurantName}, total ₹${d.total}, ETA ${d.etaMinutes} min. Shall I place this alternative? Reply yes to confirm.`
      : `Here is your order: ${d.items.length} item(s) from ${d.restaurantName}, total ₹${d.total}, ETA ${d.etaMinutes} min.${high} Shall I place it? Reply yes to confirm.`;
    return {
      text: alternative,
      toolCalls: [],
    };
  }
  if (last.tool === "place_order") {
    return { text: last.isError ? "I couldn't place that order." : "Your order has been placed.", toolCalls: [] };
  }
  return { text: "Done.", toolCalls: [] };
}
