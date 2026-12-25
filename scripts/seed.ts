/**
 * Loads data/restaurants.json and data/dishes.json into MongoDB (idempotent upserts).
 *
 * Field mapping (dataset -> model), nothing else is invented:
 *   restaurants: id -> externalId, name, city, cuisine -> cuisines[1], description,
 *                lat/lng -> location, rating, is_open -> isOpen,
 *                open_hours -> openHours, price_band -> priceBand
 *     derived:   prepTimeMinutes = rounded mean of the restaurant's dishes' prep_minutes
 *                isVeg           = every dish of the restaurant has veg_type "veg"
 *   dishes:      id -> externalId, restaurant_id -> restaurant (ObjectId ref), name,
 *                veg_type "veg" -> isVeg, veg_type "egg" -> isEggetarian,
 *                jain_friendly -> isJain, spice_level -> spiceLevel,
 *                allergens (normalised), price, prep_minutes -> prepTimeMinutes, rating
 *     defaults:  available = true, description = "", category = "" (not in the dataset)
 *
 * Restaurant descriptions may contain prompt injections; they are stored verbatim as inert text.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { config } from "../src/config";
import { connectDb, disconnectDb, Dish, Restaurant } from "../src/db";
import { normalizeAllergen } from "../src/rules";

const restaurantRow = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.preprocess(
    (value) => (typeof value === "string" ? value.toLowerCase() : value),
    z.union([z.boolean(), z.enum(["true", "false"]).transform((value) => value === "true")]),
  ),
  price_band: z.number(),
});

const dishRow = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
});

const readJson = <T>(file: string, schema: z.ZodType<T>): T[] => {
  const raw = JSON.parse(readFileSync(path.join(__dirname, "..", "data", file), "utf8")) as unknown;
  return z.array(schema).parse(raw);
};

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};

export async function seedDatabase(): Promise<{ restaurants: number; dishes: number }> {
  const restaurants = readJson("restaurants.json", restaurantRow);
  const dishes = readJson("dishes.json", dishRow);
  if (restaurants.length !== 120 || dishes.length !== 3000) {
    throw new Error(
      `Official dataset count mismatch: expected 120 restaurants and 3000 dishes, received ${restaurants.length} restaurants and ${dishes.length} dishes.`,
    );
  }

  const dishesByRestaurant = new Map<string, z.infer<typeof dishRow>[]>();
  for (const d of dishes) {
    const list = dishesByRestaurant.get(d.restaurant_id) ?? [];
    list.push(d);
    dishesByRestaurant.set(d.restaurant_id, list);
  }

  await Restaurant.bulkWrite(
    restaurants.map((r) => {
      const own = dishesByRestaurant.get(r.id) ?? [];
      const prep = own.length ? Math.round(median(own.map((d) => d.prep_minutes))) : 20;
      return {
        updateOne: {
          filter: { externalId: r.id },
          update: {
            $set: {
              externalId: r.id,
              name: r.name,
              cuisines: [r.cuisine],
              city: r.city,
              isVeg: own.length > 0 && own.every((d) => d.veg_type === "veg"),
              rating: r.rating,
              location: { lat: r.lat, lng: r.lng },
              prepTimeMinutes: prep,
              isOpen: r.is_open,
              description: r.description,
              openHours: r.open_hours,
              priceBand: r.price_band,
            },
          },
          upsert: true,
        },
      };
    }),
  );

  const saved = await Restaurant.find({}, { externalId: 1 }).lean();
  const idByExternal = new Map(saved.map((r) => [r.externalId, r._id]));

  await Dish.bulkWrite(
    dishes.map((d) => {
      const restaurant = idByExternal.get(d.restaurant_id);
      if (!restaurant) throw new Error(`Dish ${d.id} references unknown restaurant ${d.restaurant_id}`);
      return {
        updateOne: {
          filter: { externalId: d.id },
          update: {
            $set: {
              externalId: d.id,
              restaurant,
              name: d.name,
              description: "",
              category: "",
              price: d.price,
              isVeg: d.veg_type === "veg",
              isJain: d.jain_friendly,
              isEggetarian: d.veg_type !== "nonveg",
              spiceLevel: d.spice_level,
              allergens: d.allergens.map(normalizeAllergen),
              prepTimeMinutes: d.prep_minutes,
              available: true,
              rating: d.rating,
            },
          },
          upsert: true,
        },
      };
    }),
  );

  const restaurantIds = restaurants.map((r) => r.id);
  const dishIds = dishes.map((d) => d.id);
  await Dish.deleteMany({ externalId: { $nin: dishIds } });
  await Restaurant.deleteMany({ externalId: { $nin: restaurantIds } });

  return { restaurants: restaurants.length, dishes: dishes.length };
}

async function main() {
  const uri = config.mongoUri();
  if (!uri) throw new Error("MONGODB_URI is not set; cannot seed the database.");
  await connectDb(uri);
  const counts = await seedDatabase();
  console.log(`Seeded ${counts.restaurants} restaurants and ${counts.dishes} dishes.`);
  await disconnectDb();
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
