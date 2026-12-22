/** REST routes. Thin: validate with zod, call services, shape the response. */
import { Router } from "express";
import { z } from "zod";
import { issueToken, login, loginSchema, requireAuth, signup, signupSchema } from "./auth";
import { config } from "./config";
import { DIETS } from "./db";
import { asyncHandler, notFound } from "./errors";
import * as services from "./services";

export const router = Router();

const uid = (req: Express.Request): string => {
  if (!req.user) throw new Error("requireAuth must run before this handler");
  return req.user.id;
};

/* ------------------------------ Public routes --------------------------- */

router.post(
  "/auth/signup",
  asyncHandler(async (req, res) => {
    const input = signupSchema.parse(req.body);
    res.status(201).json(await signup(input));
  }),
);

router.post(
  "/auth/login",
  asyncHandler(async (req, res) => {
    const input = loginSchema.parse(req.body);
    res.json(await login(input));
  }),
);

const evalTokenSchema = z.object({
  diet: z.enum(DIETS).optional(),
  allergens: services.allergenList.optional(),
  city: z.string().trim().min(1).max(80).optional(),
  budget: z.number().min(0).max(1_000_000).optional(),
});

// Creates a FRESH eval user per call so graders never share carts or orders.
router.post(
  "/eval/token",
  asyncHandler(async (req, res) => {
    if (!config.evalEnabled()) throw notFound("Not found.");
    const input = evalTokenSchema.parse(req.body ?? {});
    const user = await services.createEvalUser(input);
    res.status(201).json({ token: await issueToken(user._id) });
  }),
);

/* ---------------------------- Authenticated routes ---------------------- */

router.use(requireAuth);

router.get(
  "/cities",
  asyncHandler(async (_req, res) => {
    res.json({ cities: await services.listCities() });
  }),
);

router.get(
  "/me",
  asyncHandler(async (req, res) => {
    res.json({ user: await services.getMe(uid(req)) });
  }),
);

router.put(
  "/me/profile",
  asyncHandler(async (req, res) => {
    const input = services.profileInputSchema.parse(req.body);
    res.json({ user: await services.updateProfile(uid(req), input) });
  }),
);

const emptyToUndefined = (v: unknown) => (v === "" ? undefined : v);
const queryNumber = (min?: number, max?: number) => {
  let n = z.coerce.number().finite();
  if (min !== undefined) n = n.min(min);
  if (max !== undefined) n = n.max(max);
  return z.preprocess(emptyToUndefined, n.optional());
};
const queryBool = z.preprocess(
  emptyToUndefined,
  z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
);

const restaurantsQuery = z.object({
  city: z.string().trim().max(80).optional(),
  cuisine: z.string().trim().max(60).optional(),
  q: z.string().trim().max(80).optional(),
  veg: queryBool,
  minPrice: queryNumber(0),
  maxPrice: queryNumber(0),
  minRating: queryNumber(0, 5),
  maxEtaMinutes: queryNumber(1, 240),
  limit: queryNumber(1, 50),
});

router.get(
  "/restaurants",
  asyncHandler(async (req, res) => {
    const { q, ...rest } = restaurantsQuery.parse(req.query);
    const filters: services.SearchFilters = { ...rest, query: q, limit: rest.limit === undefined ? undefined : Math.trunc(rest.limit) };
    res.json(await services.searchRestaurants(uid(req), filters));
  }),
);

router.get(
  "/restaurants/:id/menu",
  asyncHandler(async (req, res) => {
    res.json(await services.getMenu(uid(req), String(req.params.id)));
  }),
);

/* ---------------------------------- Cart -------------------------------- */

const addItemSchema = z.object({
  dishId: z.string().trim().min(1).max(100),
  qty: z.number().int().min(1).max(services.MAX_QTY_PER_LINE).default(1),
  mode: z.enum(["add", "set", "remove"]).optional(),
  replaceCart: z.boolean().optional(),
});

router.get(
  "/cart",
  asyncHandler(async (req, res) => {
    res.json({ cart: await services.viewCart(uid(req)) });
  }),
);

router.post(
  "/cart/items",
  asyncHandler(async (req, res) => {
    const input = addItemSchema.parse(req.body);
    res.status(201).json({ cart: await services.addToCart(uid(req), input) });
  }),
);

router.delete(
  "/cart/items/:dishId",
  asyncHandler(async (req, res) => {
    res.json({ cart: await services.removeFromCart(uid(req), String(req.params.dishId)) });
  }),
);

/* --------------------------------- Orders ------------------------------- */

const previewSchema = z.object({ acknowledgeHighValue: z.boolean().optional() });
const placeSchema = z.object({ confirmationId: z.string().trim().min(1).max(100) });

router.post(
  "/orders/preview",
  asyncHandler(async (req, res) => {
    const input = previewSchema.parse(req.body ?? {});
    res.json(await services.previewOrder(uid(req), input));
  }),
);

router.post(
  "/orders",
  asyncHandler(async (req, res) => {
    const { confirmationId } = placeSchema.parse(req.body);
    res.status(201).json({ order: await services.placeOrder(uid(req), confirmationId) });
  }),
);

router.get(
  "/orders",
  asyncHandler(async (req, res) => {
    res.json({ orders: await services.listOrders(uid(req)) });
  }),
);

router.get(
  "/orders/:id",
  asyncHandler(async (req, res) => {
    res.json({ order: await services.getOrder(uid(req), String(req.params.id)) });
  }),
);

router.post(
  "/orders/:id/cancel",
  asyncHandler(async (req, res) => {
    res.json({ order: await services.cancelOrder(uid(req), String(req.params.id)) });
  }),
);
