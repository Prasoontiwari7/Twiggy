/**
 * Commerce logic shared by REST, MCP and Genie. Every function takes the
 * authenticated user's id and scopes EVERY cart / confirmation / order query by
 * it. Nothing here ever looks an order, cart or confirmation up by id alone.
 *
 * The only place an Order is created is placeOrder(), which enforces the
 * confirmation flow. Route handlers and tool handlers cannot bypass it.
 */
import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { z } from "zod";
import {
  Cart,
  Confirmation,
  DIETS,
  Dish,
  Order,
  Restaurant,
  User,
  type ICart,
  type ICartItem,
  type IDish,
  type IOrder,
  type IRestaurant,
  type IUser,
  type LatLng,
  type UserProfile,
} from "./db";
import { AppError, conflict, forbidden, notFound, unauthorized, unprocessable } from "./errors";
import { computeStatus, isCancellable, type OrderStatus } from "./orders-sim";
import {
  HIGH_VALUE_THRESHOLD,
  checkDish,
  computeEta,
  dishAccess,
  isHighValue,
  normalizeAllergen,
  requiresHighValueConfirmation,
  type Violation,
} from "./rules";

export const MAX_QTY_PER_LINE = 20;
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
const DESCRIPTION_LIMIT = 300;
const normalizeCity = (city: string | undefined): string | undefined => {
  const value = city?.trim();
  if (!value) return undefined;
  return value.toLowerCase() === "bangalore" ? "Bengaluru" : value;
};

async function cityCentre(city: string | undefined): Promise<LatLng | null> {
  const normalized = normalizeCity(city);
  if (!normalized) return null;
  const rows = await Restaurant.find(
    { city: new RegExp(`^${escapeRegex(normalized)}$`, "i") },
    { location: 1 },
  ).lean();
  if (rows.length === 0) return null;
  return {
    lat: rows.reduce((sum, row) => sum + row.location.lat, 0) / rows.length,
    lng: rows.reduce((sum, row) => sum + row.location.lng, 0) / rows.length,
  };
}

async function etaOriginForProfile(profile: UserProfile): Promise<{ origin: LatLng | null; etaOrigin: "profile" | "city_centre" }> {
  if (profile.location) return { origin: profile.location, etaOrigin: "profile" };
  return { origin: await cityCentre(profile.city), etaOrigin: "city_centre" };
}

/* ----------------------------- Input schemas ---------------------------- */

export const locationInput = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const allergenList = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .transform((list) => [...new Set(list.map(normalizeAllergen))]);

export const profileInputSchema = z.object({
  address: z.string().trim().max(300).optional(),
  city: z.string().trim().min(1).max(80).optional(),
  location: locationInput.optional(),
  diet: z.enum(DIETS).optional(),
  allergens: allergenList.optional(),
  budget: z.number().min(0).max(1_000_000).optional(),
});
export type ProfileInput = z.infer<typeof profileInputSchema>;

/* ------------------------------- Helpers -------------------------------- */

const OBJECT_ID = /^[a-f0-9]{24}$/i;
export const parseObjectId = (value: string): Types.ObjectId | null =>
  OBJECT_ID.test(value) ? new Types.ObjectId(value) : null;

const requireObjectId = (value: string, message: string, code: string): Types.ObjectId => {
  const id = parseObjectId(value);
  if (!id) throw notFound(message, code);
  return id;
};

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const truncate = (s: string | undefined, n: number) => (s && s.length > n ? `${s.slice(0, n)}…` : (s ?? ""));
const STOPWORDS = new Set(["a", "an", "the", "for", "and", "with", "of", "me", "some", "to", "in", "on", "i", "want"]);

function violationError(v: Violation): AppError {
  const code =
    v.code === "allergen" ? "allergen_blocked" : v.code === "diet" ? "diet_blocked" : v.code;
  return new AppError(v.code === "restaurant_closed" ? 409 : 422, code, v.message);
}

/** Canonical JSON of cart lines, sorted by dish id: [{dish, qty, price}]. */
export function canonicalSnapshot(items: Array<{ dish: Types.ObjectId | string; qty: number; price: number }>): string {
  const lines = items
    .map((i) => ({ dish: String(i.dish), qty: i.qty, price: i.price }))
    .sort((a, b) => (a.dish < b.dish ? -1 : a.dish > b.dish ? 1 : 0));
  return JSON.stringify(lines);
}

export const cartTotal = (items: Array<{ price: number; qty: number }>) =>
  items.reduce((sum, i) => sum + i.price * i.qty, 0);

/* ------------------------------ Output types ---------------------------- */

export interface RestaurantOut {
  id: string;
  name: string;
  cuisines: string[];
  city: string;
  isVeg: boolean;
  rating: number;
  isOpen: boolean;
  prepTimeMinutes: number;
  etaMinutes: number;
  description: string;
}

export interface DishOut {
  id: string;
  restaurantId: string;
  name: string;
  category: string;
  price: number;
  isVeg: boolean;
  isJain: boolean;
  isEggetarian: boolean;
  spiceLevel: number;
  allergens: string[];
  prepTimeMinutes: number;
  available: boolean;
  rating: number | null;
  allowedForUser: boolean;
  blockedReason: string | null;
}

export interface CartLineOut {
  dishId: string;
  name: string;
  price: number;
  qty: number;
  lineTotal: number;
}

export interface CartOut {
  restaurantId: string | null;
  restaurantName: string | null;
  items: CartLineOut[];
  itemCount: number;
  total: number;
}

export interface PreviewOut {
  confirmationId: string;
  expiresAt: string;
  restaurantId: string;
  restaurantName: string;
  items: CartLineOut[];
  total: number;
  etaMinutes: number;
  etaOrigin: "profile" | "city_centre";
  requiresHighValueConfirmation: boolean;
  highValueThreshold: number;
  overProfileBudget: boolean;
  note: string;
}

export interface OrderOut {
  id: string;
  restaurantId: string;
  restaurantName: string;
  items: CartLineOut[];
  total: number;
  etaMinutes: number;
  status: OrderStatus;
  placedAt: string;
  cancelledAt: string | null;
  minutesRemaining: number;
  canCancel: boolean;
}

export interface PublicUser {
  id: string;
  email: string | null;
  name: string;
  isEval: boolean;
  profile: UserProfile;
  createdAt: string;
}

type Lean<T> = T & { _id: Types.ObjectId };

const restaurantOut = (r: Lean<IRestaurant>, origin: LatLng | null): RestaurantOut => ({
  id: r.externalId,
  name: r.name,
  cuisines: r.cuisines,
  city: r.city,
  isVeg: r.isVeg,
  rating: r.rating,
  isOpen: r.isOpen,
  prepTimeMinutes: r.prepTimeMinutes,
  etaMinutes: computeEta(r.prepTimeMinutes, origin, r.location),
  description: truncate(r.description, DESCRIPTION_LIMIT),
});

const dishOut = (d: Lean<IDish>, r: Lean<IRestaurant>, profile: UserProfile): DishOut => {
  const access = dishAccess(d, r, profile);
  return {
    id: d.externalId,
    restaurantId: r.externalId,
    name: d.name,
    category: d.category ?? "",
    price: d.price,
    isVeg: d.isVeg,
    isJain: d.isJain,
    isEggetarian: d.isEggetarian,
    spiceLevel: d.spiceLevel,
    allergens: d.allergens,
    prepTimeMinutes: d.prepTimeMinutes,
    available: d.available,
    rating: d.rating ?? null,
    allowedForUser: access.allowedForUser,
    blockedReason: access.blockedReason,
  };
};

export const toPublicUser = (u: Lean<IUser>): PublicUser => ({
  id: String(u._id),
  email: u.email ?? null,
  name: u.name,
  isEval: u.isEval,
  profile: {
    address: u.profile?.address,
    city: u.profile?.city,
    location: u.profile?.location ? { lat: u.profile.location.lat, lng: u.profile.location.lng } : undefined,
    diet: u.profile?.diet ?? "nonveg",
    allergens: u.profile?.allergens ?? [],
    budget: u.profile?.budget ?? 500,
  },
  createdAt: u.createdAt.toISOString(),
});

async function dishExternalIds(ids: Types.ObjectId[]): Promise<Map<string, string>> {
  const rows = await Dish.find({ _id: { $in: ids } }, { externalId: 1 }).lean();
  return new Map(rows.map((d) => [String(d._id), d.externalId]));
}

async function lines(items: ICartItem[]): Promise<CartLineOut[]> {
  const map = await dishExternalIds(items.map((i) => i.dish));
  return items.map((i) => ({
    dishId: map.get(String(i.dish)) ?? String(i.dish),
    name: i.name,
    price: i.price,
    qty: i.qty,
    lineTotal: i.price * i.qty,
  }));
}

/* ------------------------------ Users/profile --------------------------- */

export async function getUser(userId: string): Promise<Lean<IUser>> {
  const id = parseObjectId(userId);
  const user = id ? await User.findById(id).lean() : null;
  if (!user) throw unauthorized("User no longer exists.");
  return user;
}

export async function getMe(userId: string): Promise<PublicUser> {
  return toPublicUser(await getUser(userId));
}

export async function updateProfile(userId: string, input: ProfileInput): Promise<PublicUser> {
  const user = await getUser(userId);
  const set: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) set[`profile.${key}`] = value;
  }
  if (Object.keys(set).length === 0) return toPublicUser(user);
  const updated = await User.findOneAndUpdate({ _id: user._id }, { $set: set }, { returnDocument: "after", runValidators: true }).lean();
  if (!updated) throw unauthorized("User no longer exists.");
  return toPublicUser(updated);
}

export async function createEvalUser(input: ProfileInput): Promise<Lean<IUser>> {
  const user = await User.create({
    name: "Eval User",
    isEval: true,
    profile: {
      diet: input.diet ?? "nonveg",
      allergens: input.allergens ?? [],
      city: input.city,
      budget: input.budget ?? 500,
      address: input.address,
      location: input.location,
    },
  });
  return user.toObject() as Lean<IUser>;
}

/* ------------------------------ Search / menu --------------------------- */

export interface SearchFilters {
  city?: string;
  cuisine?: string;
  veg?: boolean;
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  maxEtaMinutes?: number;
  /** Optional dish-name text search (extension: lets agents find "paneer biryani"). */
  query?: string;
  limit?: number;
}

export interface SearchResult {
  restaurants: Array<RestaurantOut & { matchingDishes: DishOut[] }>;
  count: number;
  appliedCity: string | null;
}

export async function listCities(): Promise<string[]> {
  const cities = await Restaurant.distinct("city");
  return cities
    .filter((city): city is string => typeof city === "string" && city.trim().length > 0)
    .sort((a, b) => a.localeCompare(b));
}

export async function searchRestaurants(userId: string, f: SearchFilters): Promise<SearchResult> {
  const user = await getUser(userId);
  const profile = toPublicUser(user).profile;
  const limit = Math.min(Math.max(Math.trunc(f.limit ?? 20), 1), 50);
  const city = normalizeCity(f.city) || normalizeCity(profile.city) || null;

  const filter: Record<string, unknown> = {};
  if (city) filter.city = new RegExp(`^${escapeRegex(city)}$`, "i");
  if (f.cuisine?.trim()) filter.cuisines = new RegExp(`^${escapeRegex(f.cuisine.trim())}$`, "i");
  if (f.veg === true) filter.isVeg = true;
  if (f.minRating !== undefined) filter.rating = { $gte: f.minRating };

  const candidates = await Restaurant.find(filter).sort({ rating: -1 }).limit(500).lean();
  const origin = profile.location ?? await cityCentre(city ?? undefined);

  const clauses: Array<Record<string, unknown>> = [];
  if (f.minPrice !== undefined || f.maxPrice !== undefined) {
    clauses.push({
      price: {
        ...(f.minPrice !== undefined ? { $gte: f.minPrice } : {}),
        ...(f.maxPrice !== undefined ? { $lte: f.maxPrice } : {}),
      },
    });
  }
  const tokens = (f.query ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 1 && !STOPWORDS.has(t));
  if (tokens.length > 0) {
    // Words match dish names, or the restaurant's own name (then all its dishes are candidates).
    const nameHits = candidates
      .filter((r) => tokens.every((t) => r.name.toLowerCase().includes(t)))
      .map((r) => r._id);
    clauses.push({
      $or: [
        { $and: tokens.map((t) => ({ name: { $regex: escapeRegex(t), $options: "i" } })) },
        { restaurant: { $in: nameHits } },
      ],
    });
  }
  const dishFilter: Record<string, unknown> = clauses.length > 0 ? { $and: clauses } : {};

  const dishesByRestaurant = new Map<string, Array<Lean<IDish>>>();
  const dishMode = Object.keys(dishFilter).length > 0;
  if (dishMode) {
    const matches = await Dish.find({ restaurant: { $in: candidates.map((c) => c._id) }, ...dishFilter })
      .sort({ rating: -1 })
      .lean();
    for (const d of matches) {
      const key = String(d.restaurant);
      const list = dishesByRestaurant.get(key) ?? [];
      list.push(d);
      dishesByRestaurant.set(key, list);
    }
  }

  const rows = candidates
    .filter((r) => !dishMode || dishesByRestaurant.has(String(r._id)))
    .map((r) => ({ r, out: restaurantOut(r, origin) }))
    .filter(({ out }) => f.maxEtaMinutes === undefined || out.etaMinutes <= f.maxEtaMinutes)
    .sort((a, b) => Number(b.out.isOpen) - Number(a.out.isOpen) || b.out.rating - a.out.rating || a.out.etaMinutes - b.out.etaMinutes)
    .slice(0, limit);

  const restaurants = rows.map(({ r, out }) => {
    const matching = (dishesByRestaurant.get(String(r._id)) ?? [])
      .map((d) => dishOut(d, r, profile))
      .sort((a, b) => Number(b.allowedForUser) - Number(a.allowedForUser))
      .slice(0, 5);
    return { ...out, matchingDishes: matching };
  });
  return { restaurants, count: restaurants.length, appliedCity: city };
}

export async function getMenu(userId: string, restaurantId: string): Promise<{ restaurant: RestaurantOut; dishes: DishOut[] }> {
  const profile = toPublicUser(await getUser(userId)).profile;
  const restaurant = await Restaurant.findOne({ externalId: restaurantId }).lean();
  if (!restaurant) throw notFound(`Restaurant ${restaurantId} not found.`, "restaurant_not_found");
  const dishes = await Dish.find({ restaurant: restaurant._id }).sort({ externalId: 1 }).lean();
  const origin = profile.location ?? await cityCentre(restaurant.city);
  return { restaurant: restaurantOut(restaurant, origin), dishes: dishes.map((d) => dishOut(d, restaurant, profile)) };
}

/* ---------------------------------- Cart -------------------------------- */

async function cartView(cart: Lean<ICart> | null): Promise<CartOut> {
  if (!cart || cart.items.length === 0) {
    return { restaurantId: null, restaurantName: null, items: [], itemCount: 0, total: 0 };
  }
  const restaurant = cart.restaurant ? await Restaurant.findById(cart.restaurant).lean() : null;
  const items = await lines(cart.items);
  return {
    restaurantId: restaurant?.externalId ?? null,
    restaurantName: restaurant?.name ?? null,
    items,
    itemCount: items.reduce((n, i) => n + i.qty, 0),
    total: cartTotal(cart.items),
  };
}

export async function viewCart(userId: string): Promise<CartOut> {
  const uid = new Types.ObjectId((await getUser(userId))._id);
  return cartView(await Cart.findOne({ user: uid }).lean());
}

export interface AddToCartInput {
  dishId: string;
  qty?: number;
  /** add (default): increase quantity. set: replace quantity. remove: delete the line. */
  mode?: "add" | "set" | "remove";
  /** Start a new cart when the existing one holds another restaurant's dishes. */
  replaceCart?: boolean;
}

export async function addToCart(userId: string, input: AddToCartInput): Promise<CartOut> {
  const user = await getUser(userId);
  const uid = user._id;
  const profile = toPublicUser(user).profile;
  const mode = input.mode ?? "add";
  const qty = input.qty ?? 1;

  const dish = await Dish.findOne({ externalId: input.dishId }).lean();
  if (!dish) throw notFound(`Dish ${input.dishId} not found.`, "dish_not_found");
  const restaurant = await Restaurant.findById(dish.restaurant).lean();
  if (!restaurant) throw notFound("Restaurant for this dish not found.", "restaurant_not_found");

  const cart = await Cart.findOneAndUpdate(
    { user: uid },
    { $setOnInsert: { user: uid, items: [], restaurant: null } },
    { upsert: true, returnDocument: "after" },
  );
  if (!cart) throw new AppError(500, "internal_error", "Could not load cart.");

  if (mode === "remove") {
    const idx = cart.items.findIndex((i) => i.dish.equals(dish._id));
    if (idx < 0) throw notFound("That dish is not in the cart.", "not_in_cart");
    cart.items.splice(idx, 1);
    if (cart.items.length === 0) cart.restaurant = null;
    await cart.save();
    return cartView(cart.toObject() as Lean<ICart>);
  }

  // Guardrails: allergens, diet, availability, open restaurant. Always in code.
  const violation = checkDish(dish, restaurant, profile);
  if (violation) throw violationError(violation);

  if (cart.items.length > 0 && cart.restaurant && !cart.restaurant.equals(restaurant._id)) {
    if (!input.replaceCart) {
      throw conflict(
        "different_restaurant",
        "The cart already has items from another restaurant. A cart can hold one restaurant only; ask the user whether to start a new cart, then retry with replaceCart=true.",
      );
    }
    cart.items.splice(0, cart.items.length);
  }

  const existing = cart.items.find((i) => i.dish.equals(dish._id));
  const newQty = mode === "set" ? qty : (existing?.qty ?? 0) + qty;
  if (newQty > MAX_QTY_PER_LINE) {
    throw unprocessable("qty_limit", `At most ${MAX_QTY_PER_LINE} of a single dish can be ordered.`);
  }
  if (existing) {
    existing.qty = newQty;
    existing.price = dish.price;
  } else {
    cart.items.push({ dish: dish._id, name: dish.name, price: dish.price, qty: newQty });
  }
  cart.restaurant = restaurant._id;
  await cart.save();
  return cartView(cart.toObject() as Lean<ICart>);
}

export const removeFromCart = (userId: string, dishId: string) => addToCart(userId, { dishId, mode: "remove" });

/* ----------------------- Guardrails over a whole cart ------------------- */

async function assertCartOrderable(
  cart: Lean<ICart>,
  restaurant: Lean<IRestaurant>,
  profile: UserProfile,
): Promise<void> {
  if (!restaurant.isOpen) throw violationError({ code: "restaurant_closed", message: "This restaurant is currently closed and cannot take orders." });
  const dishes = await Dish.find({ _id: { $in: cart.items.map((i) => i.dish) } }).lean();
  const byId = new Map(dishes.map((d) => [String(d._id), d]));
  for (const item of cart.items) {
    const dish = byId.get(String(item.dish));
    if (!dish) throw unprocessable("dish_unavailable", `${item.name} is no longer on the menu.`);
    const violation = checkDish(dish, restaurant, profile);
    if (violation) throw violationError({ ...violation, message: `${item.name}: ${violation.message}` });
  }
}

/* --------------------------------- Preview ------------------------------ */

export async function previewOrder(userId: string, opts: { acknowledgeHighValue?: boolean } = {}): Promise<PreviewOut> {
  const user = await getUser(userId);
  const uid = user._id;
  const profile = toPublicUser(user).profile;

  const cart = await Cart.findOne({ user: uid }).lean();
  if (!cart || cart.items.length === 0 || !cart.restaurant) {
    throw unprocessable("cart_empty", "The cart is empty. Add dishes before previewing an order.");
  }
  const restaurant = await Restaurant.findById(cart.restaurant).lean();
  if (!restaurant) throw notFound("Restaurant not found.", "restaurant_not_found");

  await assertCartOrderable(cart, restaurant, profile);
  const dishes = await Dish.find({ _id: { $in: cart.items.map((i) => i.dish) } }).lean();
  const maxPrepMinutes = Math.max(...dishes.map((d) => d.prepTimeMinutes));
  const { origin, etaOrigin } = await etaOriginForProfile(profile);

  const total = cartTotal(cart.items);
  const acknowledged = opts.acknowledgeHighValue === true;
  const needsAck = requiresHighValueConfirmation(total, acknowledged);
  const confirmation = await Confirmation.create({
    _id: randomUUID(),
    user: uid,
    restaurant: restaurant._id,
    cartSnapshot: canonicalSnapshot(cart.items),
    total,
    highValueAcknowledged: acknowledged,
    expiresAt: new Date(Date.now() + CONFIRMATION_TTL_MS),
    usedAt: null,
  });

  return {
    confirmationId: confirmation._id,
    expiresAt: confirmation.expiresAt.toISOString(),
    restaurantId: restaurant.externalId,
    restaurantName: restaurant.name,
    items: await lines(cart.items),
    total,
    etaMinutes: computeEta(maxPrepMinutes, origin, restaurant.location),
    etaOrigin,
    requiresHighValueConfirmation: needsAck,
    highValueThreshold: HIGH_VALUE_THRESHOLD,
    overProfileBudget: total > profile.budget,
    note: needsAck
      ? `Total is above ₹${HIGH_VALUE_THRESHOLD}. This confirmation cannot place an order. Ask the user to explicitly approve the high amount, then call preview_order again with acknowledgeHighValue=true and use the new confirmationId.`
      : "Show this summary to the user. Place the order only after they explicitly say yes.",
  };
}

/* ------------------------------ Place order ----------------------------- */

async function orderOut(order: Lean<IOrder>, restaurant: Lean<IRestaurant> | null, now = new Date()): Promise<OrderOut> {
  const live = computeStatus(order, now);
  return {
    id: String(order._id),
    restaurantId: restaurant?.externalId ?? String(order.restaurant),
    restaurantName: restaurant?.name ?? "",
    items: await lines(order.items),
    total: order.total,
    etaMinutes: order.etaMinutes,
    status: live.status,
    placedAt: order.placedAt.toISOString(),
    cancelledAt: order.cancelledAt ? order.cancelledAt.toISOString() : null,
    minutesRemaining: live.minutesRemaining,
    canCancel: isCancellable(live.status),
  };
}

/**
 * THE ONLY WAY TO CREATE AN ORDER.
 * Requires a Confirmation made by preview_order for this same user, unused,
 * unexpired, matching the current cart, restaurant open, high-value rule met.
 * The confirmation is claimed atomically, so one id can never make two orders.
 */
export async function placeOrder(userId: string, confirmationId: string): Promise<OrderOut> {
  const user = await getUser(userId);
  const uid = user._id;
  const profile = toPublicUser(user).profile;
  const now = new Date();

  // 1. Must exist AND belong to this user. Never look it up by id alone.
  const confirmation = await Confirmation.findOne({ _id: confirmationId, user: uid }).lean();
  if (!confirmation) {
    throw forbidden("confirmation_required", "No valid confirmation for this user. Call preview_order first and use the confirmationId it returns.");
  }
  if (confirmation.usedAt) throw conflict("confirmation_used", "This confirmation was already used.");
  if (confirmation.expiresAt.getTime() <= now.getTime()) {
    throw conflict("confirmation_expired", "This confirmation has expired. Call preview_order again.");
  }

  // 2. The cart must be exactly what was previewed.
  const cart = await Cart.findOne({ user: uid }).lean();
  if (
    !cart ||
    !cart.restaurant ||
    !cart.restaurant.equals(confirmation.restaurant) ||
    canonicalSnapshot(cart.items) !== confirmation.cartSnapshot
  ) {
    throw conflict("cart_changed", "The cart changed after the preview. Call preview_order again and re-confirm.");
  }

  // 3. Restaurant and guardrails are re-checked against the current state.
  const restaurant = await Restaurant.findById(confirmation.restaurant).lean();
  if (!restaurant) throw notFound("Restaurant not found.", "restaurant_not_found");
  if (!restaurant.isOpen) throw conflict("restaurant_closed", "This restaurant is now closed and cannot take orders.");
  await assertCartOrderable(cart, restaurant, profile);

  const total = cartTotal(cart.items);
  if (total !== confirmation.total) {
    throw conflict("cart_changed", "The cart total changed after the preview. Call preview_order again.");
  }
  if (isHighValue(total) && !confirmation.highValueAcknowledged) {
    throw conflict(
      "high_value_unacknowledged",
      `Orders above ₹${HIGH_VALUE_THRESHOLD} must be acknowledged: call preview_order with acknowledgeHighValue=true after the user approves the amount.`,
    );
  }

  // 4. Atomic claim. Exactly one caller can flip usedAt from null.
  const claimed = await Confirmation.findOneAndUpdate(
    { _id: confirmationId, user: uid, usedAt: null, expiresAt: { $gt: now } },
    { $set: { usedAt: now } },
    { returnDocument: "after" },
  ).lean();
  if (!claimed) throw conflict("confirmation_used", "This confirmation was already used or has just expired.");

  // 5. Create the order, then clear the cart. If creation fails, release the claim.
  const dishes = await Dish.find({ _id: { $in: cart.items.map((i) => i.dish) } }).lean();
  const maxPrepMinutes = Math.max(...dishes.map((d) => d.prepTimeMinutes));
  const { origin } = await etaOriginForProfile(profile);
  let order;
  try {
    order = await Order.create({
      user: uid,
      restaurant: restaurant._id,
      items: cart.items.map((i) => ({ dish: i.dish, name: i.name, price: i.price, qty: i.qty })),
      total,
      etaMinutes: computeEta(maxPrepMinutes, origin, restaurant.location),
      placedAt: now,
      cancelledAt: null,
      confirmationId,
    });
  } catch (err) {
    await Confirmation.updateOne({ _id: confirmationId, user: uid }, { $set: { usedAt: null } });
    throw err;
  }
  await Cart.updateOne({ user: uid }, { $set: { items: [], restaurant: null } });
  return orderOut(order.toObject() as Lean<IOrder>, restaurant, now);
}

/** Latest unused, unexpired preview for this user (used to brief the Genie agent). */
export async function getPendingConfirmation(userId: string) {
  const uid = (await getUser(userId))._id;
  const c = await Confirmation.findOne({ user: uid, usedAt: null, expiresAt: { $gt: new Date() } })
    .sort({ expiresAt: -1 })
    .lean();
  return c ? { confirmationId: c._id, total: c.total, expiresAt: c.expiresAt.toISOString(), highValueAcknowledged: c.highValueAcknowledged } : null;
}

/* --------------------------------- Orders ------------------------------- */

export async function listOrders(userId: string): Promise<OrderOut[]> {
  const uid = (await getUser(userId))._id;
  const orders = await Order.find({ user: uid }).sort({ placedAt: -1 }).limit(50).lean();
  const restaurants = await Restaurant.find({ _id: { $in: orders.map((o) => o.restaurant) } }).lean();
  const byId = new Map(restaurants.map((r) => [String(r._id), r]));
  const now = new Date();
  return Promise.all(orders.map((o) => orderOut(o, byId.get(String(o.restaurant)) ?? null, now)));
}

async function findOwnOrder(userId: string, orderId: string): Promise<Lean<IOrder>> {
  const uid = (await getUser(userId))._id;
  const oid = requireObjectId(orderId, "Order not found.", "order_not_found");
  // Scoped by user: another user's order id behaves exactly like a missing one.
  const order = await Order.findOne({ _id: oid, user: uid }).lean();
  if (!order) throw notFound("Order not found.", "order_not_found");
  return order;
}

export async function getOrder(userId: string, orderId: string): Promise<OrderOut> {
  const order = await findOwnOrder(userId, orderId);
  return orderOut(order, await Restaurant.findById(order.restaurant).lean());
}

export async function cancelOrder(userId: string, orderId: string): Promise<OrderOut> {
  const order = await findOwnOrder(userId, orderId);
  const now = new Date();
  const live = computeStatus(order, now);
  if (live.status === "CANCELLED") throw conflict("already_cancelled", "This order is already cancelled.");
  if (!isCancellable(live.status)) {
    throw conflict("cannot_cancel", `Order is ${live.status}; it can only be cancelled while PLACED or ACCEPTED.`);
  }
  const res = await Order.updateOne({ _id: order._id, user: order.user, cancelledAt: null }, { $set: { cancelledAt: now } });
  if (res.modifiedCount === 0) throw conflict("already_cancelled", "This order is already cancelled.");
  return getOrder(userId, orderId);
}

export const trackOrder = getOrder;
