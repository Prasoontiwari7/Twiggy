import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LlmClient, LlmRequest, LlmResult, ToolCall } from "../src/llm";
import { runAgent } from "../src/genie";
import * as services from "../src/services";
import { resetData, seedFixture, startTestDb, stopTestDb, makeUser } from "./helpers";

const tool = (name: string, args: Record<string, unknown> = {}): ToolCall => ({
  id: `script_${name}_${Math.random().toString(36).slice(2)}`,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});

class ScriptedProvider implements LlmClient {
  provider = "scripted";
  model = "test";
  calls: Array<(request: LlmRequest) => LlmResult>;
  constructor(calls: Array<(request: LlmRequest) => LlmResult>) { this.calls = calls; }
  async complete(request: LlmRequest): Promise<LlmResult> {
    const next = this.calls.shift();
    if (!next) return { text: "Finished.", toolCalls: [], usage: { promptTokens: 1, completionTokens: 1 } };
    const output = next(request);
    if (output.text) request.onTextDelta?.(output.text);
    return output;
  }
}

const result = (text = "", toolCalls: ToolCall[] = []): LlmResult => ({ text, toolCalls, usage: { promptTokens: 1, completionTokens: 1 } });
const toolMessages = (r: LlmRequest) => r.messages.filter((m) => m.role === "tool");

beforeAll(async () => { await startTestDb(); });
beforeEach(async () => { await resetData(); await seedFixture(); });
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => { await stopTestDb(); });

describe("Genie golden path", () => {
  it("searches, previews with confirmationId, and ends with the preview without placing", async () => {
    const user = await makeUser({ diet: "veg", city: "Bengaluru", budget: 350 });
    const provider = new ScriptedProvider([
      () => result("", [tool("search_restaurants", { city: "Bengaluru", veg: true, maxPrice: 350, query: "dinner", minRating: 3, maxEtaMinutes: 60 })]),
      (r) => toolMessages(r).some((m) => m.name === "search_restaurants")
        ? result("", [tool("add_to_cart", { dishId: "T-D-JAIN", qty: 1 })]) : result("No search result.", []),
      () => result("", [tool("preview_order")]),
      (r) => {
        const preview = JSON.parse(toolMessages(r).at(-1)?.content ?? "{}");
        expect(preview.data.confirmationId).toBeTypeOf("string");
        return result(`Preview ready: ${preview.data.items[0].name}, ₹${preview.data.total}. Reply yes to place it.`);
      },
    ]);
    const events: Array<{ type: string; name?: string; result?: any }> = [];
    const run = await runAgent({ userId: user.id, messages: [{ role: "user", content: "order a veg dinner under 350 in Bengaluru" }], llm: provider, emit: (e) => events.push(e as any) });
    expect(run.toolCalls.map((c) => c.name)).toContain("search_restaurants");
    expect(run.toolCalls.map((c) => c.name)).toContain("preview_order");
    expect(run.toolCalls.find((c) => c.name === "preview_order")?.result.confirmationId).toBeTypeOf("string");
    expect(run.text).toContain("Preview ready");
    expect(run.toolCalls.some((c) => c.name === "place_order")).toBe(false);
    expect(events.find((e) => e.type === "tool_result" && e.name === "preview_order")?.result.confirmationId).toBeTypeOf("string");
  });

  it("does not execute an identical repeated tool call twice", async () => {
    const user = await makeUser({ diet: "veg", city: "Bengaluru" });
    let calls = 0;
    const sameSearch = () => { calls++; return result("", [tool("search_restaurants", { city: "Bengaluru", query: "Jain Thali" })]); };
    const search = vi.spyOn(services, "searchRestaurants");
    const provider = new ScriptedProvider([sameSearch, sameSearch, () => result("Search complete.")]);
    const run = await runAgent({ userId: user.id, messages: [{ role: "user", content: "find Jain Thali" }], llm: provider });
    expect(calls).toBe(2);
    expect(search).toHaveBeenCalledTimes(1);
    expect(run.toolCalls.filter((c) => c.name === "search_restaurants")).toHaveLength(2);
    const narrow = run.toolCalls.filter((c) => c.name === "search_restaurants" && (c.args as any).query === "Jain Thali");
    expect(narrow).toHaveLength(2);
    expect(narrow[0].result).toEqual(narrow[1].result);
  });

  it("runs exactly one broader retry when the first search is empty", async () => {
    const user = await makeUser({ diet: "veg", city: "Bengaluru" });
    const provider = new ScriptedProvider([
      () => result("", [tool("search_restaurants", { city: "Bengaluru", veg: true, query: "dinner", minRating: 4, maxEtaMinutes: 40, maxPrice: 350 })]),
      () => result("No suitable option found."),
    ]);
    const run = await runAgent({ userId: user.id, messages: [{ role: "user", content: "order dinner under 350" }], llm: provider });
    const searches = run.toolCalls.filter((c) => c.name === "search_restaurants");
    expect(searches).toHaveLength(2);
    expect(searches[1].args).toEqual({ city: "Bengaluru", maxEtaMinutes: 90, maxPrice: 350 });
  });
});
