import { randomUUID } from "node:crypto";
import mongoose, { Schema, Types } from "mongoose";

export const DIETS = ["veg", "nonveg", "jain", "eggetarian"] as const;
export type Diet = (typeof DIETS)[number];

/* ----------------------------- Interfaces ----------------------------- */

export interface LatLng {
  lat: number;
  lng: number;
}

export interface UserProfile {
  address?: string;
  city?: string;
  location?: LatLng;
  diet: Diet;
  allergens: string[];
  budget: number;
}

export interface IUser {
  _id: Types.ObjectId;
  email?: string;
  passwordHash?: string;
  name: string;
  isEval: boolean;
  profile: UserProfile;
  createdAt: Date;
}

export interface IToken {
  _id: Types.ObjectId;
  tokenHash: string;
  userId: Types.ObjectId;
  expiresAt: Date;
}

export interface IRestaurant {
  _id: Types.ObjectId;
  externalId: string;
  name: string;
  cuisines: string[];
  city: string;
  isVeg: boolean;
  rating: number;
  location: LatLng;
  prepTimeMinutes: number;
  isOpen: boolean;
  description: string;
  openHours?: string;
  priceBand?: number;
}

export interface IDish {
  _id: Types.ObjectId;
  externalId: string;
  restaurant: Types.ObjectId;
  name: string;
  description: string;
  category: string;
  price: number;
  isVeg: boolean;
  isJain: boolean;
  isEggetarian: boolean;
  spiceLevel: number;
  allergens: string[];
  prepTimeMinutes: number;
  available: boolean;
  rating?: number;
}

export interface ICartItem {
  dish: Types.ObjectId;
  name: string;
  price: number;
  qty: number;
}

export interface ICart {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  restaurant: Types.ObjectId | null;
  items: ICartItem[];
}

export interface IConfirmation {
  _id: string;
  user: Types.ObjectId;
  restaurant: Types.ObjectId;
  cartSnapshot: string;
  total: number;
  highValueAcknowledged: boolean;
  expiresAt: Date;
  usedAt: Date | null;
}

export interface IOrder {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  restaurant: Types.ObjectId;
  items: ICartItem[];
  total: number;
  etaMinutes: number;
  placedAt: Date;
  cancelledAt: Date | null;
  confirmationId?: string;
}

/* ------------------------------- Schemas ------------------------------- */

const lowerStrings = [{ type: String, lowercase: true, trim: true }];

const locationSchema = new Schema<LatLng>(
  { lat: { type: Number, required: true, min: -90, max: 90 }, lng: { type: Number, required: true, min: -180, max: 180 } },
  { _id: false },
);

const userSchema = new Schema<IUser>({
  email: { type: String, lowercase: true, trim: true },
  passwordHash: { type: String },
  name: { type: String, required: true, trim: true, default: "Guest" },
  isEval: { type: Boolean, default: false },
  profile: {
    address: { type: String, trim: true },
    city: { type: String, trim: true },
    location: { type: locationSchema },
    diet: { type: String, enum: DIETS, default: "nonveg" },
    allergens: { type: lowerStrings, default: [] },
    budget: { type: Number, default: 500, min: 0 },
  },
  createdAt: { type: Date, default: Date.now },
});
// Unique only when an email exists, so eval users (no email) never collide.
userSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: "string" } } });

const tokenSchema = new Schema<IToken>({
  tokenHash: { type: String, required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  expiresAt: { type: Date, required: true },
});
tokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const restaurantSchema = new Schema<IRestaurant>({
  externalId: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  cuisines: { type: [String], default: [] },
  city: { type: String, required: true },
  isVeg: { type: Boolean, default: false },
  rating: { type: Number, default: 0 },
  location: { type: locationSchema, required: true },
  prepTimeMinutes: { type: Number, required: true },
  isOpen: { type: Boolean, default: true },
  // Stored as inert text. It is never interpreted as an instruction anywhere.
  description: { type: String, default: "" },
  openHours: { type: String },
  priceBand: { type: Number },
});
restaurantSchema.index({ cuisines: 1 });
restaurantSchema.index({ rating: -1 });
restaurantSchema.index({ city: 1, rating: -1 });

const dishSchema = new Schema<IDish>({
  externalId: { type: String, required: true, unique: true },
  restaurant: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true },
  name: { type: String, required: true },
  description: { type: String, default: "" },
  category: { type: String, default: "" },
  price: { type: Number, required: true, min: 0 },
  isVeg: { type: Boolean, default: false },
  isJain: { type: Boolean, default: false },
  isEggetarian: { type: Boolean, default: false },
  // The dataset uses a 0-5 scale (its README says 1-5, the data contains 0).
  spiceLevel: { type: Number, min: 0, max: 5, default: 0 },
  allergens: { type: lowerStrings, default: [] },
  prepTimeMinutes: { type: Number, default: 15 },
  available: { type: Boolean, default: true },
  rating: { type: Number },
});
dishSchema.index({ restaurant: 1 });

const cartItemSchema = new Schema<ICartItem>(
  {
    dish: { type: Schema.Types.ObjectId, ref: "Dish", required: true },
    name: { type: String, required: true },
    price: { type: Number, required: true },
    qty: { type: Number, required: true, min: 1, max: 20 },
  },
  { _id: false },
);

const cartSchema = new Schema<ICart>({
  user: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
  restaurant: { type: Schema.Types.ObjectId, ref: "Restaurant", default: null },
  items: { type: [cartItemSchema], default: [] },
});

const confirmationSchema = new Schema<IConfirmation>({
  _id: { type: String, default: () => randomUUID() },
  user: { type: Schema.Types.ObjectId, ref: "User", required: true },
  restaurant: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true },
  cartSnapshot: { type: String, required: true },
  total: { type: Number, required: true },
  highValueAcknowledged: { type: Boolean, default: false },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
});
// Rows are kept for an hour after expiry so place_order can answer "expired"
// (409) instead of "unknown" (403); Mongo's TTL monitor removes them later.
confirmationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });
confirmationSchema.index({ user: 1, expiresAt: -1 });

const orderSchema = new Schema<IOrder>({
  user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  restaurant: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true },
  items: { type: [cartItemSchema], required: true },
  total: { type: Number, required: true },
  etaMinutes: { type: Number, required: true },
  placedAt: { type: Date, default: Date.now },
  cancelledAt: { type: Date, default: null },
  confirmationId: { type: String },
});
// Belt and braces: one confirmation can never back two orders.
orderSchema.index({ confirmationId: 1 }, { unique: true, partialFilterExpression: { confirmationId: { $type: "string" } } });

/* -------------------------------- Models -------------------------------- */

const reuse = <T>(name: string, schema: Schema<T>) =>
  (mongoose.models[name] as mongoose.Model<T> | undefined) ?? mongoose.model<T>(name, schema);

export const User = reuse<IUser>("User", userSchema);
export const Token = reuse<IToken>("Token", tokenSchema);
export const Restaurant = reuse<IRestaurant>("Restaurant", restaurantSchema);
export const Dish = reuse<IDish>("Dish", dishSchema);
export const Cart = reuse<ICart>("Cart", cartSchema);
export const Confirmation = reuse<IConfirmation>("Confirmation", confirmationSchema);
export const Order = reuse<IOrder>("Order", orderSchema);

/* ------------------------------ Connection ------------------------------ */

export const isDbReady = () => mongoose.connection.readyState === 1;

export async function connectDb(uri: string): Promise<void> {
  mongoose.set("strictQuery", true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  await Promise.all(
    [User, Token, Restaurant, Dish, Cart, Confirmation, Order].map((m) =>
      m.init().catch((err) => {
        console.error(`[db] index build failed for ${m.modelName}:`, err instanceof Error ? err.message : err);
      }),
    ),
  );
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
}

export { mongoose };
