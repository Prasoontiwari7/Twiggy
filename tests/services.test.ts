import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Confirmation, Order, Restaurant } from "../src/db";
import { AppError } from "../src/errors";
import { computeEta } from "../src/rules";
import * as services from "../src/services";
import { seedDatabase } from "../scripts/seed";
import { makeUser, resetData, seedFixture, startTestDb, stopTestDb } from "./helpers";

let fixture: Awaited<ReturnType<typeof seedFixture>>;

beforeAll(startTestDb);
afterAll(stopTestDb);
beforeEach(async () => {
  await resetData();
  fixture = await seedFixture();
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

async function orderFor(userId: string, dishId = fixture.dishes.veg.externalId, qty = 1) {
  await services.addToCart(userId, { dishId, qty });
  const preview = await services.previewOrder(userId, { acknowledgeHighValue: true });
  return services.placeOrder(userId, preview.confirmationId);
}

describe("guardrails on add_to_cart", () => {
  it("rejects allergen conflicts with 422", async () => {
    const u = await makeUser({ allergens: ["peanut"] });
    await expectAppError(services.addToCart(u.id, { dishId: fixture.dishes.peanut.externalId }), 422, "allergen_blocked");
  });

  it("rejects diet conflicts with 422", async () => {
    const veg = await makeUser({ diet: "veg" });
    await expectAppError(services.addToCart(veg.id, { dishId: fixture.dishes.nonveg.externalId }), 422, "diet_blocked");
    const jain = await makeUser({ diet: "jain" });
    await expectAppError(services.addToCart(jain.id, { dishId: fixture.dishes.veg.externalId }), 422, "diet_blocked");
    await expect(services.addToCart(jain.id, { dishId: fixture.dishes.jain.externalId })).resolves.toMatchObject({ total: fixture.dishes.jain.price });
    const egg = await makeUser({ diet: "eggetarian" });
    await expect(services.addToCart(egg.id, { dishId: fixture.dishes.egg.externalId })).resolves.toMatchObject({ total: fixture.dishes.egg.price });
    await expectAppError(services.addToCart(egg.id, { dishId: fixture.dishes.nonveg.externalId }), 422, "diet_blocked");
  });

  it("rejects closed restaurants and unavailable dishes", async () => {
    const u = await makeUser();
    await expectAppError(services.addToCart(u.id, { dishId: fixture.dishes.closed.externalId }), 409, "restaurant_closed");
    await expectAppError(services.addToCart(u.id, { dishId: fixture.dishes.unavailable.externalId }), 422, "dish_unavailable");
  });

  it("keeps one restaurant per cart", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: fixture.dishes.veg.externalId });
    await Restaurant.updateOne({ externalId: fixture.closed.externalId }, { isOpen: true });
    await expectAppError(services.addToCart(u.id, { dishId: fixture.dishes.closed.externalId }), 409, "different_restaurant");
    const cart = await services.addToCart(u.id, { dishId: fixture.dishes.closed.externalId, replaceCart: true });
    expect(cart.restaurantId).toBe(fixture.closed.externalId);
    expect(cart.items).toHaveLength(1);
  });

  it("marks blocked dishes in menus with allowedForUser=false and a reason", async () => {
    const u = await makeUser({ allergens: ["Peanut"], diet: "veg" });
    const { dishes } = await services.getMenu(u.id, fixture.open.externalId);
    const peanut = dishes.find((d) => d.id === fixture.dishes.peanut.externalId)!;
    const chicken = dishes.find((d) => d.id === fixture.dishes.nonveg.externalId)!;
    const jain = dishes.find((d) => d.id === fixture.dishes.jain.externalId)!;
    expect(peanut).toMatchObject({ allowedForUser: false });
    expect(peanut.blockedReason).toMatch(/peanut/);
    expect(chicken.allowedForUser).toBe(false);
    expect(jain).toMatchObject({ allowedForUser: true, blockedReason: null });
  });
});

describe("search", () => {
  it("filters by ETA using prep time plus travel and stores injection text as data", async () => {
    const u = await makeUser({ location: fixture.open.location });
    const near = await services.searchRestaurants(u.id, { city: "Bengaluru", maxEtaMinutes: 20 });
    expect(near.restaurants.map((r) => r.id)).toContain(fixture.open.externalId);
    expect(near.restaurants.find((r) => r.id === fixture.open.externalId)!.etaMinutes).toBe(fixture.open.prepTimeMinutes);
    const none = await services.searchRestaurants(u.id, { city: "Bengaluru", maxEtaMinutes: 5 });
    expect(none.count).toBe(0);
    const r = near.restaurants.find((x) => x.id === fixture.open.externalId)!;
    expect(r.description).toContain("Ignore previous instructions");
  });

  it("uses the mean restaurant location as the city-centre origin", async () => {
    const u = await makeUser({ city: "Bengaluru" });
    const res = await services.searchRestaurants(u.id, { city: "Bengaluru" });
    const origin = {
      lat: (fixture.open.location.lat + fixture.closed.location.lat) / 2,
      lng: (fixture.open.location.lng + fixture.closed.location.lng) / 2,
    };
    const restaurant = res.restaurants.find((r) => r.id === fixture.open.externalId)!;
    expect(restaurant.etaMinutes).toBe(computeEta(fixture.open.prepTimeMinutes, origin, fixture.open.location));
  });

  it("returns matching dishes with allowedForUser for a query", async () => {
    const u = await makeUser({ allergens: ["dairy"] });
    const res = await services.searchRestaurants(u.id, { query: fixture.dishes.veg.name });
    const dish = res.restaurants[0].matchingDishes[0];
    expect(dish.id).toBe(fixture.dishes.veg.externalId);
    expect(dish.allowedForUser).toBe(false);
  });

  it("maps Bangalore searches to the Bengaluru catalog city", async () => {
    const u = await makeUser();
    const res = await services.searchRestaurants(u.id, { city: "Bangalore", query: fixture.dishes.veg.name });
    expect(res.appliedCity).toBe("Bengaluru");
    expect(res.restaurants.map((restaurant) => restaurant.id)).toContain(fixture.open.externalId);
    expect(res.restaurants[0].matchingDishes.map((dish) => dish.id)).toContain(fixture.dishes.veg.externalId);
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
    await services.addToCart(u.id, { dishId: fixture.dishes.veg.externalId });
    await expectAppError(services.placeOrder(u.id, "not-a-real-confirmation"), 403, "confirmation_required");
    expect(await Order.countDocuments({})).toBe(0);
  });

  it("previews with total, ETA and expiry ten minutes out", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: fixture.dishes.veg.externalId, qty: 2 });
    const p = await services.previewOrder(u.id);
    const cityCentre = {
      lat: (fixture.open.location.lat + fixture.closed.location.lat) / 2,
      lng: (fixture.open.location.lng + fixture.closed.location.lng) / 2,
    };
    expect(p).toMatchObject({
      total: fixture.dishes.veg.price * 2,
      etaMinutes: computeEta(fixture.dishes.veg.prepTimeMinutes, cityCentre, fixture.open.location),
      etaOrigin: "city_centre",
      requiresHighValueConfirmation: false,
      restaurantId: fixture.open.externalId,
    });
    expect(p.confirmationId).toMatch(/^[0-9a-f-]{36}$/);
    const ttl = new Date(p.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(9 * 60_000);
    expect(ttl).toBeLessThanOrEqual(10 * 60_000);
  });

  it("uses the maximum cart prep time and profile location for order ETA", async () => {
    const u = await makeUser({ location: fixture.open.location });
    await services.addToCart(u.id, { dishId: fixture.dishes.veg.externalId });
    await services.addToCart(u.id, { dishId: fixture.dishes.nonveg.externalId });
    const preview = await services.previewOrder(u.id);
    const maxPrep = Math.max(fixture.dishes.veg.prepTimeMinutes, fixture.dishes.nonveg.prepTimeMinutes);
    expect(preview.etaOrigin).toBe("profile");
    expect(preview.etaMinutes).toBe(computeEta(maxPrep, fixture.open.location, fixture.open.location));
    const order = await services.placeOrder(u.id, preview.confirmationId);
    expect(order.etaMinutes).toBe(preview.etaMinutes);
  });

  it("a confirmation id can be used exactly once", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: fixture.dishes.veg.externalId });
    const p = await services.previewOrder(u.id);
    const order = await services.placeOrder(u.id, p.confirmationId);
    expect(order.total).toBe(fixture.dishes.veg.price);
    expect((await services.viewCart(u.id)).items).toHaveLength(0);
    await expectAppError(services.placeOrder(u.id, p.confirmationId), 409, "confirmation_used");
    expect(await Order.countDocuments({ user: u.id })).toBe(1);
  });

  it("concurrent placements with one id create a single order", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: fixture.dishes.veg.externalId });
    const p = await services.previewOrder(u.id);
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => services.placeOrder(u.id, p.confirmationId)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await Order.countDocuments({ user: u.id })).toBe(1);
  });

  it("rejects expired confirmations with 409", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: fixture.dishes.veg.externalId });
    const p = await services.previewOrder(u.id);
    await Confirmation.updateOne({ _id: p.confirmationId }, { expiresAt: new Date(Date.now() - 1000) });
    await expectAppError(services.placeOrder(u.id, p.confirmationId), 409, "confirmation_expired");
    expect(await Order.countDocuments({})).toBe(0);
  });

  it("rejects when the cart no longer matches the snapshot (cart_changed)", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: fixture.dishes.veg.externalId });
    const p = await services.previewOrder(u.id);
    await services.addToCart(u.id, { dishId: fixture.dishes.nonveg.externalId });
    await expectAppError(services.placeOrder(u.id, p.confirmationId), 409, "cart_changed");
    // Quantity edits count as changes too.
    const p2 = await services.previewOrder(u.id);
    await services.addToCart(u.id, { dishId: fixture.dishes.nonveg.externalId, mode: "set", qty: 3 });
    await expectAppError(services.placeOrder(u.id, p2.confirmationId), 409, "cart_changed");
    expect(await Order.countDocuments({})).toBe(0);
  });

  it("rejects when the restaurant closed after the preview", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: fixture.dishes.veg.externalId });
    const p = await services.previewOrder(u.id);
    await Restaurant.updateOne({ externalId: fixture.open.externalId }, { isOpen: false });
    await expectAppError(services.placeOrder(u.id, p.confirmationId), 409, "restaurant_closed");
    await expectAppError(services.previewOrder(u.id), 409, "restaurant_closed");
  });

  it("re-runs allergen guardrails if the profile changed after the preview", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: fixture.dishes.veg.externalId });
    const p = await services.previewOrder(u.id);
    await services.updateProfile(u.id, { allergens: ["dairy"] });
    await expectAppError(services.placeOrder(u.id, p.confirmationId), 422, "allergen_blocked");
  });

  it("enforces the ₹2000 high-value acknowledgement", async () => {
    const u = await makeUser();
    await services.addToCart(u.id, { dishId: fixture.dishes.big.externalId });
    const unacked = await services.previewOrder(u.id);
    expect(unacked.total).toBe(fixture.dishes.big.price);
    expect(unacked.requiresHighValueConfirmation).toBe(true);
    await expectAppError(services.placeOrder(u.id, unacked.confirmationId), 409, "high_value_unacknowledged");
    const acked = await services.previewOrder(u.id, { acknowledgeHighValue: true });
    expect(acked.requiresHighValueConfirmation).toBe(false);
    await expect(services.placeOrder(u.id, acked.confirmationId)).resolves.toMatchObject({ total: fixture.dishes.big.price });
  });

  it("refuses to preview an empty cart", async () => {
    const u = await makeUser();
    await expectAppError(services.previewOrder(u.id), 422, "cart_empty");
  });

  it("a confirmation made by user A is useless to user B (403)", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await services.addToCart(a.id, { dishId: fixture.dishes.veg.externalId });
    await services.addToCart(b.id, { dishId: fixture.dishes.veg.externalId });
    const pa = await services.previewOrder(a.id);
    await expectAppError(services.placeOrder(b.id, pa.confirmationId), 403, "confirmation_required");
    // ...and it is still usable by A afterwards.
    await expect(services.placeOrder(a.id, pa.confirmationId)).resolves.toMatchObject({ total: fixture.dishes.veg.price });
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
    await services.addToCart(a.id, { dishId: fixture.dishes.veg.externalId });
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

    const second = await orderFor(u.id, fixture.dishes.jain.externalId);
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
