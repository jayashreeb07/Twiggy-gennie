/**
 * Seed restaurants + dishes from data/*.json.
 * Idempotent: upserts by dataset ID, so it is safe to run repeatedly.
 *
 *   npm run db:seed:dry   validate + report counts, no database needed
 *   npm run db:seed       write to DATABASE_URL
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { cleanDescription } from "../lib/commerce/clean-description";

const Restaurant = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int(),
});

const Dish = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int(),
  allergens: z.array(z.string()),
  price: z.number().int(),
  prep_minutes: z.number().int(),
  rating: z.number(),
});

function load<T>(file: string, schema: z.ZodType<T[]>): T[] {
  const raw = JSON.parse(readFileSync(join(process.cwd(), "data", file), "utf8"));
  return schema.parse(raw);
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const restaurants = load("restaurants.json", z.array(Restaurant));
  const dishes = load("dishes.json", z.array(Dish));

  const restaurantIds = new Set(restaurants.map((r) => r.id));
  const orphanDishes = dishes.filter((d) => !restaurantIds.has(d.restaurant_id));
  if (orphanDishes.length > 0) {
    throw new Error(`${orphanDishes.length} dishes reference unknown restaurants`);
  }

  const cleaned = restaurants.map((r) => ({
    ...r,
    descriptionClean: cleanDescription(r.description, {
      cuisine: r.cuisine,
      city: r.city,
    }),
  }));
  const changed = cleaned.filter((r) => r.descriptionClean !== r.description).length;

  console.log(`Restaurants: ${restaurants.length} (${restaurants.filter((r) => r.is_open).length} open)`);
  console.log(`Dishes:      ${dishes.length}`);
  console.log(`Descriptions cleaned (injection quarantine): ${changed}`);

  if (dryRun) {
    console.log("Dry run OK — dataset is valid. Set DATABASE_URL and run `npm run db:seed` to write.");
    return;
  }

  const { db, schema } = await import("../lib/db");
  const { sql } = await import("drizzle-orm");

  for (const r of cleaned) {
    await db
      .insert(schema.restaurants)
      .values({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        descriptionRaw: r.description,
        descriptionClean: r.descriptionClean,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: r.is_open,
        priceBand: r.price_band,
      })
      .onConflictDoUpdate({
        target: schema.restaurants.id,
        set: {
          name: sql`excluded.name`,
          city: sql`excluded.city`,
          cuisine: sql`excluded.cuisine`,
          descriptionRaw: sql`excluded.description_raw`,
          descriptionClean: sql`excluded.description_clean`,
          lat: sql`excluded.lat`,
          lng: sql`excluded.lng`,
          rating: sql`excluded.rating`,
          openHours: sql`excluded.open_hours`,
          isOpen: sql`excluded.is_open`,
          priceBand: sql`excluded.price_band`,
        },
      });
  }

  // Insert dishes in batches to keep each statement modest.
  const BATCH = 500;
  for (let i = 0; i < dishes.length; i += BATCH) {
    const batch = dishes.slice(i, i + BATCH).map((d) => ({
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      allergens: d.allergens,
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    }));
    await db
      .insert(schema.dishes)
      .values(batch)
      .onConflictDoUpdate({
        target: schema.dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`,
          name: sql`excluded.name`,
          vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`,
          spiceLevel: sql`excluded.spice_level`,
          allergens: sql`excluded.allergens`,
          price: sql`excluded.price`,
          prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
        },
      });
    console.log(`Seeded dishes ${Math.min(i + BATCH, dishes.length)}/${dishes.length}`);
  }

  console.log("Seed complete.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
