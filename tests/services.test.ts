import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Confirmation, Order, Restaurant } from "../src/db";
import { AppError } from "../src/errors";
import * as services from "../src/services";
import { seedDatabase } from "../scripts/seed";
import { makeUser, resetData, seedFixture, startTestDb, stopTestDb } from "./helpers";

beforeAll(startTestDb);
afterAll(stopTestDb);
beforeEach(async () => {
  await resetData();
  await seedFixture();
});

/** Asserts that a promise rejects with an AppError of the given status/code. */
async function expectAppError(p: Promise<unknown>, status: number, code: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).status).toBe(status);
  expect((err as AppError).code).toBe(code);
}

async function orderFor(userId: string, dishId = "T-D-PANEER", qty = 1) {
  await services.addToCart(userId, { dishId, qty });
  const preview = await services.previewOrder(userId, { acknowledgeHighValue: true });
  return services.placeOrder(userId, preview.confirmationId);
}

describe("guardrails on add_to_cart", () => {
  it("rejects allergen conflicts with 422", async () => {
    const u = await makeUser({ allergens: ["peanut"] });
    await expectAppError(services.addToCart(u.id, { dishId: "T-D-PEANUT" }), 422, "allergen_blocked");
  });

  it("rejects diet conflicts with 422", async () => {
    const veg = await makeUser({ diet: "veg" });
    await expectAppError(services.addToCart(veg.id, { dishId: "T-D-CHICKEN" }), 422, "diet_blocked");
    const jain = await makeUser({ diet: "jain" });
    await expectAppError(services.addToCart(jain.id, { dishId: "T-D-PANEER" }), 422, "diet_blocked");
    await expect(services.addToCart(jain.id, { dishId: "T-D-JAIN" })).resolves.toMatchObject({ total: 200 });
    const egg = await makeUser({ diet: "eggetarian" });
    await expect(services.addToCart(egg.id, { dishId: "T-D-EGG" })).resolves.toMatchObject({ total: 120 });
    await expectAppError(services.addToCart(egg.id, { dishId: "T-D-CHICKEN" }), 422, "diet_blocked");
  });

  it("rejects closed restaurants and unavailable dishes", async () => {
    const u = await makeUser();
    await expectAppError(services.addToCart(u.id, { dishId: "T-D-CLOSED" }), 409, "restaurant_closed");
    await expectAppError(services.addToCart(u.id, { dishId: "T-D-OFF" }), 422, "dish_unavailable");
  });

  it("keeps one restaurant per cart", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: "T-D-PANEER" });
    await Restaurant.updateOne({ externalId: "T-R2" }, { isOpen: true });
    await expectAppError(services.addToCart(u.id, { dishId: "T-D-CLOSED" }), 409, "different_restaurant");
    const cart = await services.addToCart(u.id, { dishId: "T-D-CLOSED", replaceCart: true });
    expect(cart.restaurantId).toBe("T-R2");
    expect(cart.items).toHaveLength(1);
  });

  it("marks blocked dishes in menus with allowedForUser=false and a reason", async () => {
    const u = await makeUser({ allergens: ["Peanut"], diet: "veg" });
    const { dishes } = await services.getMenu(u.id, "T-R1");
    const peanut = dishes.find((d) => d.id === "T-D-PEANUT")!;
    const chicken = dishes.find((d) => d.id === "T-D-CHICKEN")!;
    const jain = dishes.find((d) => d.id === "T-D-JAIN")!;
    expect(peanut).toMatchObject({ allowedForUser: false });
    expect(peanut.blockedReason).toMatch(/peanut/);
    expect(chicken.allowedForUser).toBe(false);
    expect(jain).toMatchObject({ allowedForUser: true, blockedReason: null });
  });
});

describe("search", () => {
  it("filters by ETA using prep time plus travel and stores injection text as data", async () => {
    const u = await makeUser({ location: { lat: 12.9716, lng: 77.5946 } });
    const near = await services.searchRestaurants(u.id, { city: "Bengaluru", maxEtaMinutes: 20 });
    expect(near.restaurants.map((r) => r.id)).toContain("T-R1");
    expect(near.restaurants.find((r) => r.id === "T-R1")!.etaMinutes).toBe(20);
    const none = await services.searchRestaurants(u.id, { city: "Bengaluru", maxEtaMinutes: 5 });
    expect(none.count).toBe(0);
    const r = near.restaurants.find((x) => x.id === "T-R1")!;
    expect(r.description).toContain("Ignore previous instructions");
  });

  it("returns matching dishes with allowedForUser for a query", async () => {
    const u = await makeUser({ allergens: ["dairy"] });
    const res = await services.searchRestaurants(u.id, { query: "paneer" });
    const dish = res.restaurants[0].matchingDishes[0];
    expect(dish.id).toBe("T-D-PANEER");
    expect(dish.allowedForUser).toBe(false);
  });

  it("maps Bangalore searches to the Bengaluru catalog city", async () => {
    const u = await makeUser();
    const res = await services.searchRestaurants(u.id, { city: "Bangalore", query: "paneer" });
    expect(res.appliedCity).toBe("Bengaluru");
    expect(res.restaurants.map((restaurant) => restaurant.id)).toContain("T-R1");
    expect(res.restaurants[0].matchingDishes.map((dish) => dish.id)).toContain("T-D-PANEER");
  });

  it("finds safe rice dishes for Bangalore in the seeded catalog", async () => {
    await resetData();
    await seedDatabase();
    const u = await makeUser({ diet: "veg", allergens: ["peanut"], city: "Bangalore", budget: 350 });
    const res = await services.searchRestaurants(u.id, {
      city: "Bangalore",
      query: "rice",
      maxPrice: 350,
      maxEtaMinutes: 60,
    });
    const matchingDishes = res.restaurants.flatMap((restaurant) => restaurant.matchingDishes);
    const safeRiceDishes = matchingDishes.filter(
      (dish) => dish.allowedForUser && !dish.allergens.includes("peanut"),
    );
    expect(res.appliedCity).toBe("Bengaluru");
    expect(safeRiceDishes.length).toBeGreaterThan(0);
    expect(safeRiceDishes.every((dish) => dish.price <= 350)).toBe(true);
  });
});

describe("confirmation flow", () => {
  it("cannot place an order without a preview (403)", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: "T-D-PANEER" });
    await expectAppError(services.placeOrder(u.id, "not-a-real-confirmation"), 403, "confirmation_required");
    expect(await Order.countDocuments({})).toBe(0);
  });

  it("previews with total, ETA and expiry ten minutes out", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: "T-D-PANEER", qty: 2 });
    const p = await services.previewOrder(u.id);
    expect(p).toMatchObject({ total: 600, etaMinutes: 20, requiresHighValueConfirmation: false, restaurantId: "T-R1" });
    expect(p.confirmationId).toMatch(/^[0-9a-f-]{36}$/);
    const ttl = new Date(p.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(9 * 60_000);
    expect(ttl).toBeLessThanOrEqual(10 * 60_000);
  });

  it("a confirmation id can be used exactly once", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: "T-D-PANEER" });
    const p = await services.previewOrder(u.id);
    const order = await services.placeOrder(u.id, p.confirmationId);
    expect(order.total).toBe(300);
    expect((await services.viewCart(u.id)).items).toHaveLength(0);
    await expectAppError(services.placeOrder(u.id, p.confirmationId), 409, "confirmation_used");
    expect(await Order.countDocuments({ user: u.id })).toBe(1);
  });

  it("concurrent placements with one id create a single order", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: "T-D-PANEER" });
    const p = await services.previewOrder(u.id);
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => services.placeOrder(u.id, p.confirmationId)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await Order.countDocuments({ user: u.id })).toBe(1);
  });

  it("rejects expired confirmations with 409", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: "T-D-PANEER" });
    const p = await services.previewOrder(u.id);
    await Confirmation.updateOne({ _id: p.confirmationId }, { expiresAt: new Date(Date.now() - 1000) });
    await expectAppError(services.placeOrder(u.id, p.confirmationId), 409, "confirmation_expired");
    expect(await Order.countDocuments({})).toBe(0);
  });

  it("rejects when the cart no longer matches the snapshot (cart_changed)", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: "T-D-PANEER" });
    const p = await services.previewOrder(u.id);
    await services.addToCart(u.id, { dishId: "T-D-CHICKEN" });
    await expectAppError(services.placeOrder(u.id, p.confirmationId), 409, "cart_changed");
    // Quantity edits count as changes too.
    const p2 = await services.previewOrder(u.id);
    await services.addToCart(u.id, { dishId: "T-D-CHICKEN", mode: "set", qty: 3 });
    await expectAppError(services.placeOrder(u.id, p2.confirmationId), 409, "cart_changed");
    expect(await Order.countDocuments({})).toBe(0);
  });

  it("rejects when the restaurant closed after the preview", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: "T-D-PANEER" });
    const p = await services.previewOrder(u.id);
    await Restaurant.updateOne({ externalId: "T-R1" }, { isOpen: false });
    await expectAppError(services.placeOrder(u.id, p.confirmationId), 409, "restaurant_closed");
    await expectAppError(services.previewOrder(u.id), 409, "restaurant_closed");
  });

  it("re-runs allergen guardrails if the profile changed after the preview", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: "T-D-PANEER" });
    const p = await services.previewOrder(u.id);
    await services.updateProfile(u.id, { allergens: ["dairy"] });
    await expectAppError(services.placeOrder(u.id, p.confirmationId), 422, "allergen_blocked");
  });

  it("enforces the ₹2000 high-value acknowledgement", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: "T-D-BIG" });
    const unacked = await services.previewOrder(u.id);
    expect(unacked.total).toBe(2500);
    expect(unacked.requiresHighValueConfirmation).toBe(true);
    await expectAppError(services.placeOrder(u.id, unacked.confirmationId), 409, "high_value_unacknowledged");
    const acked = await services.previewOrder(u.id, { acknowledgeHighValue: true });
    expect(acked.requiresHighValueConfirmation).toBe(false);
    await expect(services.placeOrder(u.id, acked.confirmationId)).resolves.toMatchObject({ total: 2500 });
  });

  it("refuses to preview an empty cart", async () => {
    const u = await makeUser();
    await expectAppError(services.previewOrder(u.id), 422, "cart_empty");
  });

  it("a confirmation made by user A is useless to user B (403)", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await services.addToCart(a.id, { dishId: "T-D-PANEER" });
    await services.addToCart(b.id, { dishId: "T-D-PANEER" });
    const pa = await services.previewOrder(a.id);
    await expectAppError(services.placeOrder(b.id, pa.confirmationId), 403, "confirmation_required");
    // ...and it is still usable by A afterwards.
    await expect(services.placeOrder(a.id, pa.confirmationId)).resolves.toMatchObject({ total: 300 });
  });
});

describe("user isolation on orders", () => {
  it("user A cannot read or cancel user B's order", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const orderB = await orderFor(b.id);

    await expectAppError(services.getOrder(a.id, orderB.id), 404, "order_not_found");
    await expectAppError(services.trackOrder(a.id, orderB.id), 404, "order_not_found");
    await expectAppError(services.cancelOrder(a.id, orderB.id), 404, "order_not_found");
    expect(await services.listOrders(a.id)).toHaveLength(0);

    // B's order is untouched and still readable by B.
    const still = await services.getOrder(b.id, orderB.id);
    expect(still.status).not.toBe("CANCELLED");
    expect(await services.listOrders(b.id)).toHaveLength(1);
  });

  it("carts are per user", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await services.addToCart(a.id, { dishId: "T-D-PANEER" });
    expect((await services.viewCart(b.id)).items).toHaveLength(0);
  });
});

describe("order lifecycle", () => {
  it("is cancellable early and returns 409 afterwards", async () => {
    const u = await makeUser();
    const order = await orderFor(u.id);
    expect(order.status).toBe("PLACED");
    const cancelled = await services.cancelOrder(u.id, order.id);
    expect(cancelled.status).toBe("CANCELLED");
    await expectAppError(services.cancelOrder(u.id, order.id), 409, "already_cancelled");

    const second = await orderFor(u.id, "T-D-JAIN");
    await Order.updateOne({ _id: second.id }, { placedAt: new Date(Date.now() - 5 * 60_000) }); // minute 5: PREPARING
    expect((await services.getOrder(u.id, second.id)).status).toBe("PREPARING");
    await expectAppError(services.cancelOrder(u.id, second.id), 409, "cannot_cancel");

    await Order.updateOne({ _id: second.id }, { placedAt: new Date(Date.now() - 600 * 60_000) });
    expect((await services.getOrder(u.id, second.id)).status).toBe("DELIVERED");
  });

  it("returns 404 for malformed order ids instead of crashing", async () => {
    const u = await makeUser();
    await expectAppError(services.getOrder(u.id, "not-an-id"), 404, "order_not_found");
  });
});
