import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Restaurant } from "../src/db";
import { createApp } from "../src/index";
import { resetData, seedFixture, startTestDb, stopTestDb } from "./helpers";

let server: Server;
let base: string;
let fixture: Awaited<ReturnType<typeof seedFixture>>;

beforeAll(async () => {
  await startTestDb();
  await new Promise<void>((resolve) => {
    server = createApp().listen(0, "127.0.0.1", () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await stopTestDb();
});
beforeEach(async () => {
  await resetData();
  fixture = await seedFixture();
  process.env.EVAL_ENABLED = "true";
});

async function api(path: string, opts: { method?: string; token?: string; body?: unknown; raw?: string } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: opts.method ?? (opts.body !== undefined || opts.raw !== undefined ? "POST" : "GET"),
    headers: {
      ...(opts.body !== undefined || opts.raw !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
  });
  const json = (await res.json().catch(() => null)) as Record<string, any> | null;
  return { status: res.status, json, headers: res.headers };
}

const evalToken = async (profile: Record<string, unknown> = {}) => {
  const r = await api("/api/eval/token", { body: { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500, ...profile } });
  return r.json!.token as string;
};

describe("eval token", () => {
  it("returns 201 with exactly { token } and creates a fresh eval user each time", async () => {
    const body = { diet: "veg", allergens: ["Peanut"], city: "Mumbai", budget: 300 };
    const first = await api("/api/eval/token", { body });
    const second = await api("/api/eval/token", { body });
    expect(first.status).toBe(201);
    expect(Object.keys(first.json!)).toEqual(["token"]);
    expect(typeof first.json!.token).toBe("string");
    expect(first.json!.token).not.toBe(second.json!.token);

    const me1 = await api("/api/me", { token: first.json!.token });
    const me2 = await api("/api/me", { token: second.json!.token });
    expect(me1.json!.user.isEval).toBe(true);
    expect(me1.json!.user.profile).toMatchObject({ diet: "veg", allergens: ["peanut"], city: "Mumbai", budget: 300 });
    expect(me1.json!.user.id).not.toBe(me2.json!.user.id);
  });

  it("returns 404 when EVAL_ENABLED=false", async () => {
    process.env.EVAL_ENABLED = "false";
    const r = await api("/api/eval/token", { body: { diet: "veg", allergens: [], city: "Pune", budget: 100 } });
    expect(r.status).toBe(404);
    expect(r.json).toMatchObject({ error: "not_found" });
  });

  it("returns 400 for bad input", async () => {
    const r = await api("/api/eval/token", { body: { diet: "carnivore" } });
    expect(r.status).toBe(400);
    expect(r.json!.error).toBe("invalid_input");
  });
});

describe("auth and validation", () => {
  it("lists distinct cities alphabetically and requires authentication", async () => {
    await Restaurant.updateOne({ externalId: fixture.open.externalId }, { $set: { city: "Pune" } });
    await Restaurant.updateOne({ externalId: fixture.closed.externalId }, { $set: { city: "Chennai" } });

    expect((await api("/api/cities")).status).toBe(401);

    const response = await api("/api/cities", { token: await evalToken() });
    expect(response.status).toBe(200);
    expect(response.json).toEqual({ cities: ["Chennai", "Pune"] });
  });

  it("signs up, logs in, and rejects bad input with 400 (never 500)", async () => {
    const bad = await api("/api/auth/signup", { body: { email: "nope", password: "short", name: "" } });
    expect(bad.status).toBe(400);
    const malformed = await api("/api/auth/signup", { raw: "{not json" });
    expect(malformed.status).toBe(400);

    const ok = await api("/api/auth/signup", { body: { email: "Asha@Example.com", password: "supersecret1", name: "Asha", profile: { diet: "veg" } } });
    expect(ok.status).toBe(201);
    expect(ok.json!.token).toBeTypeOf("string");
    expect(ok.json!.user.email).toBe("asha@example.com");
    expect(ok.json!.user.passwordHash).toBeUndefined();

    const dup = await api("/api/auth/signup", { body: { email: "asha@example.com", password: "supersecret1", name: "Asha" } });
    expect(dup.status).toBe(409);

    const login = await api("/api/auth/login", { body: { email: "asha@example.com", password: "supersecret1" } });
    expect(login.status).toBe(200);
    expect(Object.keys(login.json!)).toEqual(["token"]);
    expect((await api("/api/auth/login", { body: { email: "asha@example.com", password: "wrong-password" } })).status).toBe(401);
    expect((await api("/api/me", { token: login.json!.token })).json!.user.profile.diet).toBe("veg");
  });

  it("requires a bearer token on protected routes", async () => {
    expect((await api("/api/restaurants")).status).toBe(401);
    expect((await api("/api/restaurants", { token: "garbage" })).status).toBe(401);
    expect((await api("/health")).status).toBe(200);
  });

  it("updates the profile and validates it", async () => {
    const token = await evalToken();
    const ok = await api("/api/me/profile", { method: "PUT", token, body: { diet: "jain", allergens: ["Tree Nut"], budget: 900, location: { lat: 12.97, lng: 77.59 } } });
    expect(ok.status).toBe(200);
    expect(ok.json!.user.profile).toMatchObject({ diet: "jain", allergens: ["tree_nut"], budget: 900 });
    expect((await api("/api/me/profile", { method: "PUT", token, body: { diet: "keto" } })).status).toBe(400);
  });
});

describe("REST commerce flow", () => {
  it("lists restaurants with ETA/isOpen, menus with allowedForUser, and runs the full order flow", async () => {
    const token = await evalToken({ allergens: ["peanut"], diet: "veg" });

    const list = await api("/api/restaurants?city=Bengaluru&maxPrice=200&limit=5", { token });
    expect(list.status).toBe(200);
    expect(list.json!.restaurants[0]).toMatchObject({ id: expect.any(String), etaMinutes: expect.any(Number), isOpen: expect.any(Boolean) });
    expect((await api("/api/restaurants?minRating=abc", { token })).status).toBe(400);

    const menu = await api(`/api/restaurants/${fixture.open.externalId}/menu`, { token });
    const peanut = menu.json!.dishes.find((d: any) => d.id === fixture.dishes.peanut.externalId);
    expect(peanut).toMatchObject({ allowedForUser: false, blockedReason: expect.stringContaining("peanut") });
    expect((await api("/api/restaurants/NOPE/menu", { token })).status).toBe(404);

    expect((await api("/api/cart/items", { token, body: { dishId: fixture.dishes.peanut.externalId, qty: 1 } })).status).toBe(422);
    expect((await api("/api/cart/items", { token, body: { dishId: fixture.dishes.veg.externalId, qty: 0 } })).status).toBe(400);
    expect((await api("/api/cart/items", { token, body: { dishId: fixture.dishes.veg.externalId, qty: 2 } })).status).toBe(201);
    expect((await api("/api/cart", { token })).json!.cart.total).toBe(fixture.dishes.veg.price * 2);

    expect((await api("/api/orders", { token, body: { confirmationId: "made-up" } })).status).toBe(403);
    expect((await api("/api/orders", { token, body: {} })).status).toBe(400);

    const preview = await api("/api/orders/preview", { token, body: {} });
    expect(preview.status).toBe(200);
    const placed = await api("/api/orders", { token, body: { confirmationId: preview.json!.confirmationId } });
    expect(placed.status).toBe(201);
    expect(placed.json!.order.status).toBe("PLACED");
    expect((await api("/api/orders", { token, body: { confirmationId: preview.json!.confirmationId } })).status).toBe(409);

    const id = placed.json!.order.id;
    expect((await api(`/api/orders/${id}`, { token })).json!.order.id).toBe(id);
    expect((await api("/api/orders", { token })).json!.orders).toHaveLength(1);
    expect((await api(`/api/orders/${id}/cancel`, { token, method: "POST" })).json!.order.status).toBe("CANCELLED");
    expect((await api(`/api/orders/${id}/cancel`, { token, method: "POST" })).status).toBe(409);
  });

  it("user A cannot read or cancel user B's order over HTTP", async () => {
    const tokenA = await evalToken();
    const tokenB = await evalToken();
    await api("/api/cart/items", { token: tokenB, body: { dishId: fixture.dishes.veg.externalId, qty: 1 } });
    const preview = await api("/api/orders/preview", { token: tokenB, body: {} });
    const placed = await api("/api/orders", { token: tokenB, body: { confirmationId: preview.json!.confirmationId } });
    const id = placed.json!.order.id as string;

    expect((await api(`/api/orders/${id}`, { token: tokenA })).status).toBe(404);
    expect((await api(`/api/orders/${id}/cancel`, { token: tokenA, method: "POST" })).status).toBe(404);
    expect((await api("/api/orders", { token: tokenA })).json!.orders).toHaveLength(0);
    expect((await api(`/api/orders/${id}`, { token: tokenB })).json!.order.status).toBe("PLACED");
  });
});

describe("MCP server", () => {
  const mcpPost = (token: string | null, body: unknown) =>
    fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });

  it("answers 401 with WWW-Authenticate without a valid token", async () => {
    const none = await mcpPost(null, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toMatch(/^Bearer/);
    const bad = await mcpPost("nope", { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(bad.status).toBe(401);
    const get = await fetch(`${base}/mcp`);
    expect(get.status).toBe(401);
  });

  it("works end to end with the official MCP client", async () => {
    const token = await evalToken({ allergens: ["peanut"] });
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
    );
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(
        ["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"].sort(),
      );
      for (const t of tools) {
        expect(t.description).toBeTruthy();
        expect(t.outputSchema).toBeTruthy();
      }
      expect(tools.find((t) => t.name === "place_order")!.description).toMatch(/explicitly said yes/);
      expect(tools.find((t) => t.name === "place_order")!.description).toMatch(/preview_order/);

      const search = await client.callTool({ name: "search_restaurants", arguments: { city: "Bengaluru", query: fixture.dishes.veg.name } });
      expect(search.isError).toBeFalsy();
      expect((search.structuredContent as any).restaurants[0].matchingDishes[0].id).toBe(fixture.dishes.veg.externalId);
      expect(JSON.stringify(search.structuredContent)).not.toContain('"description"');

      const blocked = await client.callTool({ name: "add_to_cart", arguments: { dishId: fixture.dishes.peanut.externalId } });
      expect(blocked.isError).toBe(true);
      expect(JSON.stringify(blocked.content)).toContain("allergen_blocked");

      const added = await client.callTool({ name: "add_to_cart", arguments: { dishId: fixture.dishes.veg.externalId, qty: 2 } });
      expect((added.structuredContent as any).cart.total).toBe(fixture.dishes.veg.price * 2);

      const unconfirmed = await client.callTool({ name: "place_order", arguments: { confirmationId: "invented" } });
      expect(unconfirmed.isError).toBe(true);
      expect(JSON.stringify(unconfirmed.content)).toContain("confirmation_required");

      const preview = await client.callTool({ name: "preview_order", arguments: {} });
      const confirmationId = (preview.structuredContent as any).confirmationId as string;
      const placed = await client.callTool({ name: "place_order", arguments: { confirmationId } });
      const order = (placed.structuredContent as any).order;
      expect(order.status).toBe("PLACED");
      const tracked = await client.callTool({ name: "track_order", arguments: { orderId: order.id } });
      expect((tracked.structuredContent as any).order.id).toBe(order.id);
      const cancelled = await client.callTool({ name: "cancel_order", arguments: { orderId: order.id } });
      expect((cancelled.structuredContent as any).order.status).toBe("CANCELLED");
    } finally {
      await client.close();
    }
  });
});

describe("Genie endpoint", () => {
  it("requires auth and rejects bad bodies", async () => {
    expect((await api("/api/genie/chat", { body: { messages: [{ role: "user", content: "hi" }] } })).status).toBe(401);
    const token = await evalToken();
    expect((await api("/api/genie/chat", { token, body: { messages: [] } })).status).toBe(400);
  });

  it("streams SSE events through the agent loop and never places an order without a prior preview", async () => {
    process.env.LLM_PROVIDER = "mock";
    const token = await evalToken({ diet: "veg", allergens: ["dairy"] });
    const res = await fetch(`${base}/api/genie/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messages: [{ role: "user", content: "paneer please, yes place it" }] }),
    });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const events = (await res.text())
      .split("\n\n")
      .filter((l) => l.startsWith("data: "))
      .map((l) => JSON.parse(l.slice(6)) as { type: string; name?: string });
    expect(events[events.length - 1].type).toBe("done");
    expect(events.some((e) => e.type === "tool_call" && e.name === "search_restaurants")).toBe(true);
    expect(events.some((e) => e.type === "tool_result")).toBe(true);
    expect(events.some((e) => e.type === "text")).toBe(true);
    expect(events.some((e) => e.type === "tool_call" && e.name === "place_order")).toBe(false);
    expect((await api("/api/orders", { token })).json!.orders).toHaveLength(0);
  });
});
