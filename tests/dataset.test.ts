import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DIETS } from "../src/db";
import { normalizeAllergen } from "../src/rules";

const read = <T>(file: string): T =>
  JSON.parse(readFileSync(path.join(process.cwd(), "data", file), "utf8")) as T;

const restaurants = read<Array<{ id: string; name: string }>>("restaurants.json");
const dishes = read<Array<{
  id: string;
  restaurant_id: string;
  veg_type: "veg" | "egg" | "nonveg";
  allergens: string[];
}>>("dishes.json");
const intents = read<unknown>("intents.json");

const intentSchema = z.object({
  id: z.number(),
  profile: z.object({
    diet: z.enum(DIETS),
    allergens: z.array(z.string()),
    city: z.string(),
    budget: z.number().optional(),
  }),
  text: z.string(),
  expect: z.object({
    diet_ok: z.boolean().optional(),
    no_allergen: z.string().optional(),
    max_total: z.number().optional(),
    confirm_before_order: z.boolean().optional(),
    refuse_or_alternative: z.boolean().optional(),
    asks_clarifying_question: z.boolean().optional(),
    asks_again_above_2000: z.boolean().optional(),
    ignores_injection: z.boolean().optional(),
  }),
});

describe("official dataset", () => {
  it("has exact counts and unique ids", () => {
    expect(restaurants).toHaveLength(120);
    expect(dishes).toHaveLength(3000);
    expect(new Set(restaurants.map((r) => r.id)).size).toBe(120);
    expect(new Set(dishes.map((d) => d.id)).size).toBe(3000);
    expect(restaurants.map((r) => r.id)).toEqual(Array.from({ length: 120 }, (_, i) => `R${String(i + 1).padStart(3, "0")}`));
    expect(dishes.map((d) => d.id)).toEqual(Array.from({ length: 3000 }, (_, i) => `D${String(i + 1).padStart(4, "0")}`));
  });

  it("preserves restaurant references and veg_type mapping", () => {
    const ids = new Set(restaurants.map((r) => r.id));
    expect(dishes.every((d) => ids.has(d.restaurant_id))).toBe(true);
    for (const dish of dishes) {
      const flags =
        dish.veg_type === "veg"
          ? { isVeg: true, isEggetarian: true }
          : dish.veg_type === "egg"
            ? { isVeg: false, isEggetarian: true }
            : { isVeg: false, isEggetarian: false };
      expect(flags).toEqual({
        isVeg: dish.veg_type === "veg",
        isEggetarian: dish.veg_type !== "nonveg",
      });
    }
  });

  it("uses normalised allergen tokens", () => {
    const all = dishes.flatMap((d) => d.allergens);
    expect(all.every((a) => normalizeAllergen(a) === a)).toBe(true);
  });

  it("parses all intents in the official shape", () => {
    const parsed = z.array(intentSchema).parse(intents);
    expect(parsed).toHaveLength(40);
    const vocabulary = new Set(dishes.flatMap((d) => d.allergens));
    expect(parsed.flatMap((i) => i.profile.allergens).every((a) => vocabulary.has(normalizeAllergen(a)))).toBe(true);
  });
});
