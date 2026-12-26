import { z } from "zod";

export const dietSchema = z.enum(["veg", "jain", "eggetarian", "nonveg"]);

export const signupSchema = z.object({
  email: z.string().email(), password: z.string().min(6),
  name: z.string().optional(),
  city: z.string().default("Bengaluru"),
  address: z.string().default(""),
  diet: dietSchema.default("veg"),
  allergens: z.array(z.string()).default([]),
  budget: z.number().int().positive().nullable().optional(),
});
export const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });
export const profileSchema = z.object({
  address: z.string().default(""), city: z.string(),
  diet: dietSchema, allergens: z.array(z.string()).default([]),
  budget: z.number().int().positive().nullable().optional(),
  lat: z.number().optional(), lng: z.number().optional(),
});
export const evalTokenSchema = z.object({
  diet: dietSchema,
  allergens: z.array(z.string()).default([]),
  city: z.string(),
  budget: z.number().int().positive().optional(),
});

/* MCP tool input schemas (shared with REST/agent where they overlap). */
export const searchRestaurantsInput = {
  city: z.string().optional(), cuisine: z.string().optional(), query: z.string().optional(),
  veg_only: z.boolean().optional(), min_rating: z.number().min(0).max(5).optional(),
  max_eta_minutes: z.number().int().positive().optional(),
  max_price_band: z.number().int().min(1).max(4).optional(),
  limit: z.number().int().positive().max(50).optional(),
};
export const getMenuInput = {
  restaurant_id: z.string(), only_safe: z.boolean().optional(),
};
export const searchDishesInput = {
  query: z.string().optional(), cuisine: z.string().optional(), city: z.string().optional(),
  spice_min: z.number().int().min(0).max(5).optional(),
  spice_max: z.number().int().min(0).max(5).optional(),
  max_price: z.number().int().positive().optional(),
  max_total: z.number().int().positive().optional(),
  max_eta_minutes: z.number().int().positive().optional(),
  veg_only: z.boolean().optional(),
  extra_allergens: z.array(z.string()).optional(),
  limit: z.number().int().positive().max(50).optional(),
};
export const addToCartInput = {
  dish_id: z.string(), quantity: z.number().int().min(1).max(20).default(1),
};
export const updateCartItemInput = {
  dish_id: z.string(), quantity: z.number().int().min(0).max(20),
};
export const removeFromCartInput = { dish_id: z.string() };
export const previewOrderInput = {
  budget: z.number().int().positive().optional()
    .describe("Optional stated budget in rupees; can only tighten the profile budget"),
};
export const placeOrderInput = {
  confirmation_id: z.string(),
  confirm_high_value: z.boolean().optional()
    .describe("Must be true, after asking the user again, for orders above ₹2000"),
};
export const orderIdInput = { order_id: z.string() };
export const emptyInput = {};
