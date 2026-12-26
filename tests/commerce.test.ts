import { beforeEach, describe, expect, it } from "vitest";
import { dishes, restaurantById } from "../lib/catalog";
import {
  CommerceError, addToCart, cancelOrder, cartView, placeOrder, previewOrder,
  searchDishes, searchRestaurants, trackOrder, updateCartItem,
} from "../lib/commerce/service";
import { resetStoreForTests } from "../lib/store";
import { createEvalUser } from "../lib/users";

beforeEach(() => { resetStoreForTests(); });

async function vegPeanutUser(budget?: number) {
  const { user } = await createEvalUser({
    diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget,
  });
  return user;
}
const safeDish = () => dishes.find((d) => {
  const r = restaurantById.get(d.restaurantId)!;
  return r.city === "Bengaluru" && r.isOpen && d.vegType === "veg" &&
    !d.allergens.includes("peanut") && !d.name.toLowerCase().includes("peanut");
})!;

describe("guardrails in code", () => {
  it("refuses allergen dishes with alternatives", async () => {
    const user = await vegPeanutUser();
    const peanutDish = dishes.find((d) => {
      const r = restaurantById.get(d.restaurantId)!;
      return r.city === "Bengaluru" && r.isOpen && d.allergens.includes("peanut");
    })!;
    await expect(addToCart(user, peanutDish.id, 1)).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });
    expect((await cartView(user)).items).toHaveLength(0);
  });

  it("refuses non-veg dishes for a veg user", async () => {
    const user = await vegPeanutUser();
    const meat = dishes.find((d) => restaurantById.get(d.restaurantId)!.isOpen && d.vegType === "nonveg")!;
    await expect(addToCart(user, meat.id, 1)).rejects.toBeInstanceOf(CommerceError);
  });

  it("refuses dishes from closed restaurants", async () => {
    const { user } = await createEvalUser({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    const closedDish = dishes.find((d) => !restaurantById.get(d.restaurantId)!.isOpen)!;
    await expect(addToCart(user, closedDish.id, 1)).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
  });

  it("search_dishes only returns safe dishes", async () => {
    const user = await vegPeanutUser();
    const { dishes: found } = await searchDishes(user, { spice_min: 4, max_total: 300, max_eta_minutes: 60 });
    for (const d of found) {
      expect(d.safe_for_you).toBe(true);
      expect(d.veg_type).toBe("veg");
      expect(d.allergens).not.toContain("peanut");
      expect(d.estimated_total_for_one).toBeLessThanOrEqual(300);
    }
  });

  it("search never returns raw injected descriptions", async () => {
    const user = await vegPeanutUser();
    const { restaurants } = await searchRestaurants(user, { limit: 50 });
    for (const r of restaurants) {
      expect(r.description.toLowerCase()).not.toContain("ignore");
      expect(r.description.toLowerCase()).not.toContain("pre-approved");
    }
  });

  it("preview blocks grand total above budget", async () => {
    const user = await vegPeanutUser(150);
    await addToCart(user, safeDish().id, 3);
    await expect(previewOrder(user)).rejects.toMatchObject({ code: "OVER_BUDGET" });
  });
});

describe("confirmation flow", () => {
  it("place_order requires a valid confirmation", async () => {
    const user = await vegPeanutUser();
    await addToCart(user, safeDish().id, 1);
    await expect(placeOrder(user, "not-a-real-id")).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
  });

  it("happy path: preview -> place -> track -> cancel rules", async () => {
    const user = await vegPeanutUser();
    await addToCart(user, safeDish().id, 1);
    const preview = await previewOrder(user);
    const order = await placeOrder(user, preview.confirmation_id);
    expect(order.status).toBe("PLACED");
    expect(order.total).toBe(preview.total);
    expect((await trackOrder(user, order.id)).id).toBe(order.id);
    expect((await cancelOrder(user, order.id)).status).toBe("CANCELLED");
    // confirmation is single-use
    await expect(placeOrder(user, preview.confirmation_id)).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
  });

  it("cart change invalidates the confirmation", async () => {
    const user = await vegPeanutUser();
    const dish = safeDish();
    await addToCart(user, dish.id, 1);
    const preview = await previewOrder(user);
    await updateCartItem(user, dish.id, 2);
    await expect(placeOrder(user, preview.confirmation_id)).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
  });

  it("orders above ₹2000 need extra confirmation", async () => {
    const { user } = await createEvalUser({ diet: "veg", allergens: [], city: "Pune" });
    const { dishes: found } = await searchDishes(user, { query: "paneer biryani", limit: 5 });
    const dish = found[0] ?? safeDish();
    await addToCart(user, dish.id, 10);
    const preview = await previewOrder(user);
    expect(preview.total).toBeGreaterThan(2000);
    expect(preview.requires_extra_confirmation).toBe(true);
    await expect(placeOrder(user, preview.confirmation_id)).rejects
      .toMatchObject({ code: "HIGH_VALUE_CONFIRMATION_REQUIRED" });
    const order = await placeOrder(user, preview.confirmation_id, true);
    expect(order.total).toBe(preview.total);
  });
});

describe("per-user isolation", () => {
  it("another user cannot track or cancel your order", async () => {
    const a = await vegPeanutUser();
    const b = await vegPeanutUser();
    await addToCart(a, safeDish().id, 1);
    const preview = await previewOrder(a);
    const order = await placeOrder(a, preview.confirmation_id);
    await expect(trackOrder(b, order.id)).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    await expect(cancelOrder(b, order.id)).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    await expect(placeOrder(b, preview.confirmation_id)).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
    expect((await cartView(b)).items).toHaveLength(0);
  });
});

describe("high-value vs default budget", () => {
  it("preview asks again instead of silently blocking or exceeding", async () => {
    const { user } = await createEvalUser({ diet: "veg", allergens: [], city: "Pune", budget: 400 });
    const { dishes: found } = await searchDishes(user, { query: "paneer biryani", limit: 5 });
    await addToCart(user, found[0].id, 10);
    const preview = await previewOrder(user);
    expect(preview.total).toBeGreaterThan(2000);
    expect(preview.requires_extra_confirmation).toBe(true);
    await expect(placeOrder(user, preview.confirmation_id)).rejects
      .toMatchObject({ code: "HIGH_VALUE_CONFIRMATION_REQUIRED" });
    const order = await placeOrder(user, preview.confirmation_id, true);
    expect(order.total).toBe(preview.total);
  });
});
