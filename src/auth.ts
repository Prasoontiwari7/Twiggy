/**
 * Signup, login and opaque bearer tokens.
 *
 * Tokens are 32 random bytes (base64url). Only their SHA-256 hash is stored, so
 * a database leak does not leak usable tokens. REST, MCP and Genie all resolve
 * a bearer token through verifyToken().
 */
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { NextFunction, Request, Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { config } from "./config";
import { Token, User } from "./db";
import { AppError, conflict, unauthorized } from "./errors";
import { profileInputSchema, toPublicUser, type PublicUser } from "./services";

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export interface AuthUser {
  id: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const signupSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string().min(8).max(200),
  name: z.string().trim().min(1).max(100),
  profile: profileInputSchema.optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string().min(1).max(200),
});

/* ------------------------------ Passwords ------------------------------- */

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltB64, hashB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/* -------------------------------- Tokens -------------------------------- */

export const hashToken = (raw: string) => createHash("sha256").update(raw).digest("hex");

/** Creates a token for the user. The raw value is returned once and never stored. */
export async function issueToken(userId: string | Types.ObjectId, ttlMs = config.tokenTtlHours() * 3_600_000): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  await Token.create({
    tokenHash: hashToken(raw),
    userId: new Types.ObjectId(String(userId)),
    expiresAt: new Date(Date.now() + ttlMs),
  });
  return raw;
}

export function parseBearer(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

/** Resolves a raw token to its user id, or null if unknown/expired. */
export async function verifyToken(raw: string | null): Promise<AuthUser | null> {
  if (!raw || raw.length > 256) return null;
  const row = await Token.findOne({ tokenHash: hashToken(raw), expiresAt: { $gt: new Date() } }).lean();
  if (!row) return null;
  const exists = await User.exists({ _id: row.userId });
  return exists ? { id: String(row.userId) } : null;
}

/* ------------------------------ Account flows --------------------------- */

export async function signup(input: z.infer<typeof signupSchema>): Promise<{ token: string; user: PublicUser }> {
  const passwordHash = await hashPassword(input.password);
  try {
    const user = await User.create({
      email: input.email,
      passwordHash,
      name: input.name,
      isEval: false,
      profile: {
        diet: input.profile?.diet ?? "nonveg",
        allergens: input.profile?.allergens ?? [],
        budget: input.profile?.budget ?? 500,
        city: input.profile?.city,
        address: input.profile?.address,
        location: input.profile?.location,
      },
    });
    const token = await issueToken(user._id);
    return { token, user: toPublicUser(user.toObject()) };
  } catch (err) {
    if (err instanceof Error && (err as { code?: number }).code === 11000) {
      throw conflict("email_taken", "An account with this email already exists.");
    }
    throw err;
  }
}

export async function login(input: z.infer<typeof loginSchema>): Promise<{ token: string }> {
  const user = await User.findOne({ email: input.email }).lean();
  // Same error for unknown email and wrong password.
  const ok = user?.passwordHash ? await verifyPassword(input.password, user.passwordHash) : false;
  if (!user || !ok) throw new AppError(401, "invalid_credentials", "Email or password is incorrect.");
  return { token: await issueToken(user._id) };
}

/* ------------------------------- Middleware ----------------------------- */

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await verifyToken(parseBearer(req.header("authorization")));
    if (!user) throw unauthorized();
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}
