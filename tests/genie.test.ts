import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LlmClient, LlmRequest, LlmResult, ToolCall } from "../src/llm";
import { runAgent } from "../src/genie";
import * as services from "../src/services";
import { resetData, seedFixture, startTestDb, stopTestDb, makeUser } from "./helpers";

let fixture: Awaited<ReturnType<typeof seedFixture>>;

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

beforeAll(async () => { await startTestDb(); });
beforeEach(async () => { await resetData(); fixture = await seedFixture(); });
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => { await stopTestDb(); });

describe("Genie golden path", () => {
  it("returns cards for a budget-only food search without relying on the model", async () => {
    const user = await makeUser({diet:"veg",allergens:["peanut"],city:"Bengaluru",budget:500});
    const events: Array<{type:string;restaurants?:Array<{id:string}>;options?:Array<{name:string;price:number}>}> = [];
    const provider = new ScriptedProvider([()=>result("Choose a restaurant or dish from the options below.")]);
    const run = await runAgent({userId:user.id,messages:[{role:"user",content:"food under 500"}],llm:provider,emit:e=>events.push(e)});
    expect(run.llmCalls).toBe(0);
    expect(run.toolCalls[0].name).toBe("search_restaurants");
    expect(events.find(e=>e.type==="restaurants")?.restaurants?.length).toBeGreaterThan(0);
    const options = events.find(e=>e.type==="options")?.options ?? [];
    expect(options.length).toBeGreaterThan(0);
    expect(options.every(d=>d.price<=500&&!/peanut/i.test(d.name))).toBe(true);
  });
  it("keeps the explicit price limit, city and peanut restriction across turns", async () => {
    const user = await makeUser({diet:"veg",allergens:["peanut"],city:"Bengaluru",budget:500});
    const first = await runAgent({userId:user.id,messages:[{role:"user",content:"order a veg dinner under 350 in Bengaluru"}],
      llm:new ScriptedProvider([()=>result("",[tool("search_restaurants",{city:"Delhi",maxPrice:900})]),()=>result("Try an invented dish for ₹900.")])});
    const events: Array<{type:string;options?:Array<{name:string;price:number}>}> = [];
    const second = await runAgent({userId:user.id,messages:[
      {role:"user",content:"order a veg dinner under 350 in Bengaluru"},{role:"assistant",content:first.text},{role:"user",content:"show more"},
    ],llm:new ScriptedProvider([()=>result("",[tool("search_restaurants",{city:"Delhi",maxPrice:999})]),()=>result("Invented Feast costs ₹999.")]),emit:e=>events.push(e)});
    expect(second.toolCalls[0].args).toMatchObject({city:"Bengaluru",maxPrice:350});
    const options = events.filter(e=>e.type==="options").at(-1)?.options ?? [];
    expect(options.length).toBeGreaterThan(0);
    expect(options.every(d=>d.price<=350&&!/peanut/i.test(d.name))).toBe(true);
    expect(second.text).not.toContain("Invented Feast");
    expect(second.text).not.toContain("999");
  });

  it("opens only a returned open restaurant menu without adding to the cart", async () => {
    const user = await makeUser({diet:"veg",allergens:["peanut"],city:"Bengaluru",budget:350});
    const first = await runAgent({userId:user.id,messages:[{role:"user",content:"find dinner under 350"}],
      llm:new ScriptedProvider([()=>result("",[tool("search_restaurants",{})]),()=>result("Choose.")])});
    const history = [{role:"user" as const,content:"find dinner under 350"},{role:"assistant" as const,content:first.text}];
    const events: Array<{type:string;options?:Array<{price:number;name:string}>}> = [];
    const menu = await runAgent({userId:user.id,messages:[...history,{role:"user",content:`show menu ${fixture.open.externalId}`}],emit:e=>events.push(e)});
    expect(menu.toolCalls.map(c=>c.name)).toEqual(["get_menu"]);
    expect(events.find(e=>e.type==="options")?.options?.every(d=>d.price<=350&&!/peanut/i.test(d.name))).toBe(true);
    const closed = await runAgent({userId:user.id,messages:[...history,{role:"user",content:`show menu ${fixture.closed.externalId}`}]});
    expect(closed.toolCalls).toHaveLength(0);
    expect((await services.viewCart(user.id)).itemCount).toBe(0);
  });
  it("offers choices, then adds and previews only after a dish is selected", async () => {
    const user = await makeUser({ diet: "veg", city: "Bengaluru", budget: 350 });
    const provider = new ScriptedProvider([
      () => result("", [tool("search_restaurants", { city: "Bengaluru", veg: true, maxPrice: 350, query: "dinner", minRating: 3, maxEtaMinutes: 60 })]),
      () => result("Choose a dish."),
    ]);
    const events: Array<{ type: string; name?: string; result?: any }> = [];
    const run = await runAgent({ userId: user.id, messages: [{ role: "user", content: "order a veg dinner under 350 in Bengaluru" }], llm: provider, emit: (e) => events.push(e as any) });
    expect(run.toolCalls.map((c) => c.name)).toContain("search_restaurants");
    expect(events.some(e => e.type === "options")).toBe(true);
    expect(run.toolCalls.some(c => c.name === "add_to_cart")).toBe(false);
    expect(run.toolCalls.some((c) => c.name === "place_order")).toBe(false);
    const selected = await runAgent({userId:user.id, messages:[
      {role:"user",content:"order a veg dinner under 350 in Bengaluru"},
      {role:"assistant",content:run.text},{role:"user",content:`add ${fixture.dishes.jain.externalId}`},
    ]});
    expect(selected.toolCalls.map(c=>c.name)).toEqual(["add_to_cart","preview_order"]);
    expect((await services.listOrders(user.id)).length).toBe(0);
  });

  it("does not execute an identical repeated tool call twice", async () => {
    const user = await makeUser({ diet: "veg", city: "Bengaluru" });
    let calls = 0;
    const sameSearch = () => { calls++; return result("", [tool("search_restaurants", { city: "Bengaluru", query: fixture.dishes.jain.name })]); };
    const search = vi.spyOn(services, "searchRestaurants");
    const provider = new ScriptedProvider([sameSearch, sameSearch, () => result("Search complete.")]);
    const run = await runAgent({ userId: user.id, messages: [{ role: "user", content: `find ${fixture.dishes.jain.name}` }], llm: provider });
    expect(calls).toBe(2);
    expect(search).toHaveBeenCalledTimes(1);
    expect(run.toolCalls.filter((c) => c.name === "search_restaurants")).toHaveLength(2);
    const narrow = run.toolCalls.filter((c) => c.name === "search_restaurants" && (c.args as any).query === fixture.dishes.jain.name);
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

  it("never sends restaurant descriptions to tool results or LLM messages", async () => {
    const user = await makeUser({ city: "Bengaluru" });
    const requests: LlmRequest[] = [];
    const provider = new ScriptedProvider([
      (request) => { requests.push(request); return result("", [tool("search_restaurants", { city: "Bengaluru" })]); },
      (request) => { requests.push(request); return result("Choose."); },
    ]);
    const run = await runAgent({ userId: user.id, messages: [{ role: "user", content: "find food" }], llm: provider });
    const payload = fixture.open.description;
    expect(JSON.stringify(run.toolCalls[0].result)).not.toContain(payload);
    expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain(payload);
    expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain('"description"');
  });
});
