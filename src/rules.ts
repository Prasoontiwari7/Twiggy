/**
 * Guardrails. Pure functions, no I/O, no prompts. Every add-to-cart, preview
 * and place_order goes through these, so REST, MCP and Genie are all bound by
 * the same code regardless of what an LLM says.
 */
import type { Diet, LatLng } from "./db";

/** Orders above this amount (INR) need an explicit high-value acknowledgement. */
export const HIGH_VALUE_THRESHOLD = 2000;
/** Minutes of travel per kilometre used by the ETA formula. */
export const MINUTES_PER_KM = 4;

export interface ProfileLike {
  diet: Diet;
  allergens: string[];
  location?: LatLng | null;
  budget?: number;
}

export interface DishLike {
  allergens: string[];
  isVeg: boolean;
  isJain: boolean;
  isEggetarian: boolean;
  available: boolean;
}

export interface RestaurantLike {
  isOpen: boolean;
}

export type ViolationCode = "restaurant_closed" | "dish_unavailable" | "allergen" | "diet";

export interface Violation {
  code: ViolationCode;
  message: string;
}

/** Lower-case, trim, and unify separators so "Tree Nut" equals "tree_nut". */
export function normalizeAllergen(value: string): string {
  return value.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

/** Allergens present in both the dish and the user's list (case-insensitive). */
export function allergenConflicts(dishAllergens: string[], userAllergens: string[]): string[] {
  const user = new Set(userAllergens.map(normalizeAllergen));
  const hits = dishAllergens.map(normalizeAllergen).filter((a) => user.has(a));
  return [...new Set(hits)];
}

/** Returns a reason when the diet forbids the dish, otherwise null. */
export function dietViolation(diet: Diet, dish: Pick<DishLike, "isVeg" | "isJain" | "isEggetarian">): string | null {
  switch (diet) {
    case "veg":
      return dish.isVeg ? null : "This dish is not vegetarian and your diet is vegetarian.";
    case "jain":
      return dish.isJain && dish.isVeg ? null : "This dish is not vegetarian and Jain-friendly.";
    case "eggetarian":
      return dish.isVeg || dish.isEggetarian ? null : "This dish contains meat or fish and your diet is eggetarian.";
    case "nonveg":
    default:
      return null;
  }
}

/** First guardrail violated by (dish, restaurant, profile), or null if orderable. */
export function checkDish(dish: DishLike, restaurant: RestaurantLike, profile: ProfileLike): Violation | null {
  if (!restaurant.isOpen) {
    return { code: "restaurant_closed", message: "This restaurant is currently closed and cannot take orders." };
  }
  if (!dish.available) {
    return { code: "dish_unavailable", message: "This dish is currently unavailable." };
  }
  const hits = allergenConflicts(dish.allergens, profile.allergens);
  const profileAllergens = new Set(profile.allergens.map(normalizeAllergen));
  const eggDish = dish.isEggetarian && !dish.isVeg;
  if (hits.length > 0 || (profileAllergens.has("egg") && eggDish)) {
    const conflicts = hits.length > 0 ? hits : ["egg"];
    return { code: "allergen", message: `Contains ${conflicts.join(", ")}, which is on your allergen list.` };
  }
  const diet = dietViolation(profile.diet, dish);
  if (diet) return { code: "diet", message: diet };
  return null;
}

/** Shape used by search/menu results. */
export function dishAccess(
  dish: DishLike,
  restaurant: RestaurantLike,
  profile: ProfileLike,
): { allowedForUser: boolean; blockedReason: string | null } {
  const violation = checkDish(dish, restaurant, profile);
  return { allowedForUser: violation === null, blockedReason: violation ? violation.message : null };
}

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in kilometres. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** eta = prepTimeMinutes + ceil(distanceKm * 4); travel is 0 without a user location. */
export function computeEta(prepTimeMinutes: number, userLocation: LatLng | null | undefined, restaurantLocation: LatLng): number {
  const hasLocation =
    !!userLocation && typeof userLocation.lat === "number" && typeof userLocation.lng === "number";
  const travel = hasLocation ? Math.ceil(haversineKm(userLocation as LatLng, restaurantLocation) * MINUTES_PER_KM) : 0;
  return prepTimeMinutes + travel;
}

/** True when the order total is above the high-value threshold. */
export function isHighValue(total: number): boolean {
  return total > HIGH_VALUE_THRESHOLD;
}

/** Preview flag: high-value and the caller did not pass acknowledgeHighValue=true. */
export function requiresHighValueConfirmation(total: number, acknowledgeHighValue?: boolean): boolean {
  return isHighValue(total) && acknowledgeHighValue !== true;
}
