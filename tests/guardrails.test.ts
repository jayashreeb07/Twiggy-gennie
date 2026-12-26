import { describe, expect, it } from "vitest";
import { checkDishForUser, dietAllows, normalizeAllergen } from "../lib/commerce/guardrails";
import { computeTotals, etaMinutes, haversineKm } from "../lib/commerce/pricing";
import type { Dish } from "../lib/types";

const dish = (over: Partial<Dish>): Dish => ({
  id: "D0001", restaurantId: "R001", name: "Test Dish", vegType: "veg",
  jainFriendly: false, spiceLevel: 2, allergens: [], price: 200,
  prepMinutes: 15, rating: 4.2, ...over,
});

describe("diet mapping", () => {
  it.each([
    ["veg", "veg", true], ["veg", "egg", false], ["veg", "nonveg", false],
    ["eggetarian", "veg", true], ["eggetarian", "egg", true], ["eggetarian", "nonveg", false],
    ["nonveg", "veg", true], ["nonveg", "egg", true], ["nonveg", "nonveg", true],
  ] as const)("%s diet + %s dish = %s", (diet, vegType, ok) => {
    expect(dietAllows(diet, dish({ vegType }))).toBe(ok);
  });
  it("jain requires jain_friendly veg", () => {
    expect(dietAllows("jain", dish({ vegType: "veg", jainFriendly: true }))).toBe(true);
    expect(dietAllows("jain", dish({ vegType: "veg", jainFriendly: false }))).toBe(false);
    expect(dietAllows("jain", dish({ vegType: "egg", jainFriendly: true }))).toBe(false);
  });
});

describe("allergens", () => {
  it("normalises aliases", () => {
    expect(normalizeAllergen("Peanuts")).toBe("peanut");
    expect(normalizeAllergen("tree nuts")).toBe("tree_nut");
    expect(normalizeAllergen("prawn")).toBe("shellfish");
    expect(normalizeAllergen("milk")).toBe("dairy");
  });
  it("blocks listed allergens", () => {
    const check = checkDishForUser(dish({ allergens: ["peanut"] }),
      { diet: "nonveg", allergens: ["peanuts"] });
    expect(check.ok).toBe(false);
    expect(check.codes).toContain("ALLERGEN_BLOCKED");
  });
  it("blocks allergens implied by the dish name", () => {
    const check = checkDishForUser(dish({ name: "Prawn Curry", vegType: "nonveg", allergens: [] }),
      { diet: "nonveg", allergens: ["shellfish"] });
    expect(check.ok).toBe(false);
  });
  it("allows safe dishes", () => {
    expect(checkDishForUser(dish({}), { diet: "veg", allergens: ["peanut"] }).ok).toBe(true);
  });
});

describe("pricing and ETA", () => {
  it("budget trap: grand total exceeds dish price", () => {
    const totals = computeTotals([{ unitPrice: 280, quantity: 1 }], 5);
    expect(totals.subtotal).toBe(280);
    expect(totals.total).toBeGreaterThan(300);
  });
  it("free delivery at ₹499+", () => {
    expect(computeTotals([{ unitPrice: 499, quantity: 1 }], 10).deliveryFee).toBe(0);
  });
  it("ETA = prep + travel", () => {
    const dist = haversineKm(12.9716, 77.5946, 13.0422, 77.6136);
    expect(dist).toBeGreaterThan(7);
    expect(etaMinutes(10, dist)).toBeGreaterThan(10);
  });
});
