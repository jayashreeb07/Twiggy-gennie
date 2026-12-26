import restaurantsJson from "@/data/restaurants.json";
import dishesJson from "@/data/dishes.json";
import { cleanDescription } from "./commerce/clean-description";
import type { Dish, Restaurant } from "./types";

/**
 * The catalogue is seeded from the provided dataset. It is bundled as JSON so
 * the app runs identically with or without a database; scripts/seed.ts also
 * loads it into Postgres for the production deployment. Raw descriptions are
 * kept in memory for audit only and are never returned by any API/tool.
 */
export const restaurants: Restaurant[] = (restaurantsJson as Array<Record<string, unknown>>).map((r) => ({
  id: String(r.id), name: String(r.name), city: String(r.city), cuisine: String(r.cuisine),
  descriptionRaw: String(r.description),
  descriptionClean: cleanDescription(String(r.description), { cuisine: String(r.cuisine), city: String(r.city) }),
  lat: Number(r.lat), lng: Number(r.lng), rating: Number(r.rating),
  openHours: String(r.open_hours), isOpen: Boolean(r.is_open), priceBand: Number(r.price_band),
}));

export const dishes: Dish[] = (dishesJson as Array<Record<string, unknown>>).map((d) => ({
  id: String(d.id), restaurantId: String(d.restaurant_id), name: String(d.name),
  vegType: d.veg_type as Dish["vegType"], jainFriendly: Boolean(d.jain_friendly),
  spiceLevel: Number(d.spice_level), allergens: (d.allergens as string[]) ?? [],
  price: Number(d.price), prepMinutes: Number(d.prep_minutes), rating: Number(d.rating),
}));

export const restaurantById = new Map(restaurants.map((r) => [r.id, r]));
export const dishById = new Map(dishes.map((d) => [d.id, d]));
export const dishesByRestaurant = new Map<string, Dish[]>();
for (const d of dishes) {
  const list = dishesByRestaurant.get(d.restaurantId) ?? [];
  list.push(d); dishesByRestaurant.set(d.restaurantId, list);
}

export const CITY_CENTROIDS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};
export const CITIES = Object.keys(CITY_CENTROIDS);
