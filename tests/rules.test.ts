import { describe, expect, it } from "vitest";
import { computeStatus, isCancellable } from "../src/orders-sim";
import {
  HIGH_VALUE_THRESHOLD,
  allergenConflicts,
  checkDish,
  computeEta,
  dishAccess,
  haversineKm,
  requiresHighValueConfirmation,
} from "../src/rules";

const dish = (over: Partial<Parameters<typeof checkDish>[0]> = {}) => ({
  allergens: [] as string[],
  isVeg: false,
  isJain: false,
  isEggetarian: false,
  available: true,
  ...over,
});
const open = { isOpen: true };

describe("allergen blocking", () => {
  it("blocks when dish and user allergens intersect, case-insensitively", () => {
    const v = checkDish(dish({ allergens: ["Peanut"], isVeg: true }), open, { diet: "nonveg", allergens: ["peanut"] });
    expect(v?.code).toBe("allergen");
    expect(allergenConflicts(["TREE_NUT"], ["tree nut"])).toEqual(["tree_nut"]);
  });

  it("blocks egg dishes from an egg allergen without relying on an allergen tag", () => {
    const egg = dish({ isEggetarian: true, allergens: [] });
    const veg = dish({ isVeg: true, isEggetarian: true, allergens: [] });
    expect(checkDish(egg, open, { diet: "nonveg", allergens: ["Egg"] })?.code).toBe("allergen");
    expect(checkDish(veg, open, { diet: "nonveg", allergens: ["egg"] })).toBeNull();
  });

  it("allows a dish with no overlap and marks access flags", () => {
    expect(checkDish(dish({ allergens: ["dairy"] }), open, { diet: "nonveg", allergens: ["peanut"] })).toBeNull();
    const blocked = dishAccess(dish({ allergens: ["soy"] }), open, { diet: "nonveg", allergens: ["soy"] });
    expect(blocked.allowedForUser).toBe(false);
    expect(blocked.blockedReason).toMatch(/soy/);
  });
});

describe("diet blocking", () => {
  const profile = (diet: "veg" | "nonveg" | "jain" | "eggetarian") => ({ diet, allergens: [] });
  it("veg users only get isVeg dishes", () => {
    expect(checkDish(dish({ isVeg: false }), open, profile("veg"))?.code).toBe("diet");
    expect(checkDish(dish({ isVeg: true }), open, profile("veg"))).toBeNull();
    expect(checkDish(dish({ isEggetarian: true }), open, profile("veg"))?.code).toBe("diet");
  });
  it("jain users only get isJain dishes", () => {
    expect(checkDish(dish({ isVeg: true, isJain: false }), open, profile("jain"))?.code).toBe("diet");
    expect(checkDish(dish({ isVeg: true, isJain: true }), open, profile("jain"))).toBeNull();
    expect(checkDish(dish({ isVeg: false, isJain: true }), open, profile("jain"))?.code).toBe("diet");
  });
  it("eggetarian users get isVeg or isEggetarian dishes", () => {
    expect(checkDish(dish({ isVeg: true }), open, profile("eggetarian"))).toBeNull();
    expect(checkDish(dish({ isEggetarian: true }), open, profile("eggetarian"))).toBeNull();
    expect(checkDish(dish(), open, profile("eggetarian"))?.code).toBe("diet");
  });
  it("nonveg users may order anything", () => {
    expect(checkDish(dish(), open, profile("nonveg"))).toBeNull();
  });
});

describe("availability and closed restaurants", () => {
  it("rejects closed restaurants and unavailable dishes", () => {
    expect(checkDish(dish(), { isOpen: false }, { diet: "nonveg", allergens: [] })?.code).toBe("restaurant_closed");
    expect(checkDish(dish({ available: false }), open, { diet: "nonveg", allergens: [] })?.code).toBe("dish_unavailable");
  });
});

describe("budget threshold", () => {
  it("requires acknowledgement strictly above ₹2000", () => {
    expect(HIGH_VALUE_THRESHOLD).toBe(2000);
    expect(requiresHighValueConfirmation(2000)).toBe(false);
    expect(requiresHighValueConfirmation(2001)).toBe(true);
    expect(requiresHighValueConfirmation(2001, true)).toBe(false);
    expect(requiresHighValueConfirmation(2001, false)).toBe(true);
  });
});

describe("ETA calculation", () => {
  it("is prep time alone without a user location", () => {
    expect(computeEta(25, undefined, { lat: 12.9, lng: 77.6 })).toBe(25);
    expect(computeEta(25, null, { lat: 12.9, lng: 77.6 })).toBe(25);
  });
  it("adds ceil(distanceKm * 4) using haversine distance", () => {
    const user = { lat: 0, lng: 0 };
    const rest = { lat: 0, lng: 0.1 };
    const km = haversineKm(user, rest);
    expect(km).toBeCloseTo(11.1195, 3);
    expect(computeEta(20, user, rest)).toBe(20 + Math.ceil(km * 4)); // 20 + 45
    expect(computeEta(20, user, rest)).toBe(65);
    expect(computeEta(20, rest, rest)).toBe(20);
  });
});

describe("order lifecycle simulator", () => {
  const placedAt = new Date("2025-01-01T00:00:00Z");
  const at = (minutes: number, speed = 1) =>
    computeStatus({ placedAt, etaMinutes: 20 }, new Date(placedAt.getTime() + minutes * 60000), speed).status;

  it("moves through the statuses by elapsed simulated minutes", () => {
    expect(at(0.5)).toBe("PLACED");
    expect(at(1.5)).toBe("ACCEPTED");
    expect(at(2)).toBe("PREPARING");
    expect(at(11.9)).toBe("PREPARING");
    expect(at(12)).toBe("OUT_FOR_DELIVERY");
    expect(at(21.9)).toBe("OUT_FOR_DELIVERY");
    expect(at(22)).toBe("DELIVERED");
  });
  it("scales time with SIM_SPEED", () => {
    expect(at(1, 10)).toBe("PREPARING");
    expect(at(3, 10)).toBe("DELIVERED");
  });
  it("only allows cancelling while PLACED or ACCEPTED", () => {
    expect(isCancellable("PLACED")).toBe(true);
    expect(isCancellable("ACCEPTED")).toBe(true);
    expect(isCancellable("PREPARING")).toBe(false);
    expect(isCancellable("DELIVERED")).toBe(false);
  });
  it("reports CANCELLED when cancelledAt is set", () => {
    expect(computeStatus({ placedAt, etaMinutes: 20, cancelledAt: new Date() }, new Date(placedAt.getTime() + 999999)).status).toBe("CANCELLED");
  });
});
