import { createHash, randomUUID } from "node:crypto";
import { dishById, dishes, dishesByRestaurant, restaurantById, restaurants } from "../catalog";
import { getStore } from "../store";
import type { Cart, Dish, Order, OrderStatus, Profile, Restaurant, User } from "../types";
import { checkDishForUser, normalizeAllergens } from "./guardrails";
import { computeTotals, etaMinutes, haversineKm } from "./pricing";

export class CommerceError extends Error {
  code: string; reasons: string[]; alternatives: unknown[];
  constructor(code: string, message: string, reasons: string[] = [], alternatives: unknown[] = []) {
    super(message); this.code = code; this.reasons = reasons; this.alternatives = alternatives;
  }
  toJSON() {
    return { error: { code: this.code, message: this.message, reasons: this.reasons, alternatives: this.alternatives } };
  }
}

export async function requireProfile(user: User): Promise<Profile> {
  const profile = await getStore().getProfile(user.id);
  if (!profile) throw new CommerceError("PROFILE_MISSING", "Set up your profile (city, diet, allergens) first.");
  return profile;
}

function distanceTo(profile: Profile, r: Restaurant): number {
  return haversineKm(profile.lat, profile.lng, r.lat, r.lng);
}
function medianPrep(restaurantId: string): number {
  const list = (dishesByRestaurant.get(restaurantId) ?? []).map((d) => d.prepMinutes).sort((a, b) => a - b);
  return list.length ? list[Math.floor(list.length / 2)] : 15;
}

export function publicRestaurant(profile: Profile, r: Restaurant) {
  const dist = distanceTo(profile, r);
  return {
    id: r.id, name: r.name, city: r.city, cuisine: r.cuisine,
    description: r.descriptionClean, // never the raw description
    rating: r.rating, price_band: r.priceBand, open_hours: r.openHours,
    is_open: r.isOpen, distance_km: Math.round(dist * 10) / 10,
    eta_minutes: etaMinutes(medianPrep(r.id), dist),
  };
}

export function publicDish(profile: Profile, d: Dish, extraAllergens: string[] = []) {
  const r = restaurantById.get(d.restaurantId)!;
  const check = checkDishForUser(d, profile, extraAllergens);
  const dist = distanceTo(profile, r);
  const totals = computeTotals([{ unitPrice: d.price, quantity: 1 }], dist);
  return {
    id: d.id, name: d.name, restaurant_id: r.id, restaurant_name: r.name,
    cuisine: r.cuisine, city: r.city, price: d.price,
    estimated_total_for_one: totals.total,
    veg_type: d.vegType, jain_friendly: d.jainFriendly,
    spice_level: d.spiceLevel, allergens: d.allergens,
    prep_minutes: d.prepMinutes, rating: d.rating,
    eta_minutes: etaMinutes(d.prepMinutes, dist),
    restaurant_open: r.isOpen,
    safe_for_you: check.ok && r.isOpen,
    blocked_reasons: [...check.reasons, ...(r.isOpen ? [] : [`${r.name} is closed`])],
  };
}

export interface SearchRestaurantsInput {
  city?: string; cuisine?: string; query?: string; veg_only?: boolean;
  min_rating?: number; max_eta_minutes?: number; max_price_band?: number; limit?: number;
}

export async function searchRestaurants(user: User, input: SearchRestaurantsInput) {
  const profile = await requireProfile(user);
  const city = input.city ?? profile.city;
  let list = restaurants.filter((r) => r.isOpen && r.city.toLowerCase() === city.toLowerCase());
  if (input.cuisine) list = list.filter((r) => r.cuisine.toLowerCase().includes(input.cuisine!.toLowerCase()));
  if (input.query) {
    const q = input.query.toLowerCase();
    list = list.filter((r) => r.name.toLowerCase().includes(q) || r.cuisine.toLowerCase().includes(q));
  }
  if (input.min_rating != null) list = list.filter((r) => r.rating >= input.min_rating!);
  if (input.max_price_band != null) list = list.filter((r) => r.priceBand <= input.max_price_band!);
  if (input.veg_only) {
    list = list.filter((r) => (dishesByRestaurant.get(r.id) ?? []).some((d) => d.vegType === "veg"));
  }
  const withEta = list.map((r) => publicRestaurant(profile, r));
  const filtered = input.max_eta_minutes != null
    ? withEta.filter((r) => r.eta_minutes <= input.max_eta_minutes!) : withEta;
  filtered.sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes);
  const limit = Math.min(input.limit ?? 20, 50);
  return { city, total_count: filtered.length, restaurants: filtered.slice(0, limit) };
}

export async function getMenu(user: User, restaurantId: string, onlySafe = false) {
  const profile = await requireProfile(user);
  const r = restaurantById.get(restaurantId);
  if (!r) throw new CommerceError("RESTAURANT_NOT_FOUND", `No restaurant with id ${restaurantId}.`);
  let menu = (dishesByRestaurant.get(restaurantId) ?? []).map((d) => publicDish(profile, d));
  if (onlySafe) menu = menu.filter((d) => d.safe_for_you);
  menu.sort((a, b) => Number(b.safe_for_you) - Number(a.safe_for_you) || b.rating - a.rating);
  return { restaurant: publicRestaurant(profile, r), dishes: menu };
}

export interface SearchDishesInput {
  query?: string; cuisine?: string; city?: string;
  spice_min?: number; spice_max?: number; max_price?: number;
  max_total?: number; max_eta_minutes?: number; veg_only?: boolean;
  extra_allergens?: string[]; limit?: number;
}

/** Only safe, orderable dishes are returned — diet/allergens/city auto-applied. */
export async function searchDishes(user: User, input: SearchDishesInput) {
  const profile = await requireProfile(user);
  const city = (input.city ?? profile.city).toLowerCase();
  const extra = normalizeAllergens(input.extra_allergens ?? []);
  const results = [];
  for (const d of dishes) {
    const r = restaurantById.get(d.restaurantId)!;
    if (!r.isOpen || r.city.toLowerCase() !== city) continue;
    if (input.cuisine && !r.cuisine.toLowerCase().includes(input.cuisine.toLowerCase())) continue;
    if (input.query) {
      const terms = input.query.toLowerCase().split(/\s+/).filter((t) => t.length > 2);
      const hay = `${d.name} ${r.cuisine} ${r.name}`.toLowerCase();
      if (!terms.some((t) => hay.includes(t))) continue;
    }
    if (input.veg_only && d.vegType !== "veg") continue;
    if (input.spice_min != null && d.spiceLevel < input.spice_min) continue;
    if (input.spice_max != null && d.spiceLevel > input.spice_max) continue;
    if (input.max_price != null && d.price > input.max_price) continue;
    const pub = publicDish(profile, d, extra);
    if (!pub.safe_for_you) continue;
    if (input.max_eta_minutes != null && pub.eta_minutes > input.max_eta_minutes) continue;
    if (input.max_total != null && pub.estimated_total_for_one > input.max_total) continue;
    results.push({
      ...pub,
      why_it_fits: [
        profile.diet === "jain" ? "Jain-friendly" : d.vegType === "veg" ? "veg" : d.vegType,
        ...normalizeAllergens([...profile.allergens, ...extra]).map((a) => `no ${a.replace("_", " ")}`),
        `₹${d.price}`, `${pub.eta_minutes} min`,
      ].join(" · "),
    });
  }
  results.sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes || a.price - b.price);
  const limit = Math.min(input.limit ?? 10, 50);
  return { total_count: results.length, dishes: results.slice(0, limit) };
}

async function safeAlternatives(profile: Profile, dish: Dish, maxTotal?: number) {
  const r = restaurantById.get(dish.restaurantId);
  const { dishes: alts } = await searchDishes(
    { id: profile.userId } as User,
    { cuisine: r?.cuisine, max_total: maxTotal, limit: 3 },
  ).catch(() => ({ dishes: [] as never[] }));
  return alts.filter((a) => a.id !== dish.id).slice(0, 3);
}

export async function cartView(user: User, cart?: Cart) {
  const profile = await requireProfile(user);
  const c = cart ?? (await getStore().getCart(user.id));
  const r = c.restaurantId ? restaurantById.get(c.restaurantId) : undefined;
  const dist = r ? distanceTo(profile, r) : 0;
  const totals = computeTotals(c.items, dist);
  const items = c.items.map((i) => {
    const d = dishById.get(i.dishId)!;
    return { dish_id: d.id, name: d.name, quantity: i.quantity, unit_price: i.unitPrice,
      line_total: i.unitPrice * i.quantity, veg_type: d.vegType, allergens: d.allergens,
      spice_level: d.spiceLevel };
  });
  const prep = c.items.length
    ? Math.max(...c.items.map((i) => dishById.get(i.dishId)!.prepMinutes)) : 0;
  const warnings: string[] = [];
  if (profile.defaultBudget != null && totals.total > profile.defaultBudget) {
    warnings.push(`Total ₹${totals.total} is above your budget of ₹${profile.defaultBudget}.`);
  }
  if (totals.total > 2000) warnings.push("Total is above ₹2,000 and will need extra confirmation.");
  return {
    restaurant: r ? publicRestaurant(profile, r) : null,
    items, subtotal: totals.subtotal, delivery_fee: totals.deliveryFee,
    tax: totals.tax, total: totals.total,
    eta_minutes: c.items.length ? etaMinutes(prep, dist) : null,
    budget: profile.defaultBudget,
    within_budget: profile.defaultBudget == null ? null : totals.total <= profile.defaultBudget,
    warnings,
  };
}

async function mutateCart(user: User, cart: Cart) {
  cart.updatedAt = new Date().toISOString();
  if (cart.items.length === 0) cart.restaurantId = null;
  await getStore().saveCart(cart);
  // Any cart change invalidates outstanding confirmations.
  await getStore().invalidateConfirmations(user.id);
  return cartView(user, cart);
}

export async function addToCart(user: User, dishId: string, quantity = 1, extraAllergens: string[] = []) {
  const profile = await requireProfile(user);
  const dish = dishById.get(dishId);
  if (!dish) throw new CommerceError("DISH_NOT_FOUND", `No dish with id ${dishId}.`);
  const r = restaurantById.get(dish.restaurantId)!;
  if (!r.isOpen) {
    throw new CommerceError("RESTAURANT_CLOSED", `${r.name} is closed and cannot take orders.`,
      [`${r.name} is closed`], await safeAlternatives(profile, dish));
  }
  const check = checkDishForUser(dish, profile, extraAllergens);
  if (!check.ok) {
    throw new CommerceError(check.codes[0] ?? "GUARDRAIL_BLOCKED",
      `I can't add that: ${check.reasons.join("; ")}.`, check.reasons,
      await safeAlternatives(profile, dish));
  }
  const cart = await getStore().getCart(user.id);
  if (cart.restaurantId && cart.restaurantId !== dish.restaurantId && cart.items.length > 0) {
    const current = restaurantById.get(cart.restaurantId);
    throw new CommerceError("CART_RESTAURANT_MISMATCH",
      `Your cart has items from ${current?.name}. Clear it before ordering from ${r.name}.`);
  }
  cart.restaurantId = dish.restaurantId;
  const existing = cart.items.find((i) => i.dishId === dishId);
  const qty = Math.max(1, Math.min(20, Math.floor(quantity)));
  if (existing) existing.quantity = Math.min(20, existing.quantity + qty);
  else cart.items.push({ dishId, quantity: qty, unitPrice: dish.price });
  return mutateCart(user, cart);
}

export async function updateCartItem(user: User, dishId: string, quantity: number) {
  await requireProfile(user);
  const cart = await getStore().getCart(user.id);
  const item = cart.items.find((i) => i.dishId === dishId);
  if (!item) throw new CommerceError("ITEM_NOT_IN_CART", "That dish is not in your cart.");
  if (quantity <= 0) cart.items = cart.items.filter((i) => i.dishId !== dishId);
  else item.quantity = Math.min(20, Math.floor(quantity));
  return mutateCart(user, cart);
}

export async function removeFromCart(user: User, dishId: string) {
  return updateCartItem(user, dishId, 0);
}

export async function clearCart(user: User) {
  await requireProfile(user);
  return mutateCart(user, { userId: user.id, restaurantId: null, items: [], updatedAt: new Date().toISOString() });
}

export function cartHash(userId: string, cart: Cart, total: number, address: string): string {
  const items = [...cart.items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}x${i.quantity}@${i.unitPrice}`).join(",");
  return createHash("sha256").update(`${userId}|${cart.restaurantId}|${items}|${total}|${address}`).digest("hex");
}

/** Effective budget: a stated budget may tighten the profile budget, never loosen it. */
export function effectiveBudget(profile: Profile, stated?: number): number | null {
  if (profile.defaultBudget == null) return stated ?? null;
  if (stated == null) return profile.defaultBudget;
  return Math.min(profile.defaultBudget, stated);
}

export async function previewOrder(user: User, statedBudget?: number) {
  const profile = await requireProfile(user);
  const cart = await getStore().getCart(user.id);
  if (!cart.items.length || !cart.restaurantId) {
    throw new CommerceError("CART_EMPTY", "Your cart is empty — add a dish before previewing an order.");
  }
  const r = restaurantById.get(cart.restaurantId)!;
  if (!r.isOpen) throw new CommerceError("RESTAURANT_CLOSED", `${r.name} is closed and cannot take orders.`);
  for (const item of cart.items) {
    const dish = dishById.get(item.dishId)!;
    const check = checkDishForUser(dish, profile);
    if (!check.ok) {
      throw new CommerceError(check.codes[0] ?? "GUARDRAIL_BLOCKED",
        `I can't place this order: ${check.reasons.join("; ")}.`, check.reasons,
        await safeAlternatives(profile, dish));
    }
  }
  const view = await cartView(user, cart);
  // A budget stated in the request is a hard cap. The profile default budget
  // is also enforced — except that a high-value order (> ₹2,000) goes through
  // the explicit re-confirmation flow instead, where the user consciously
  // overrides their default. It is never silently exceeded.
  if (statedBudget != null && view.total > statedBudget) {
    throw new CommerceError("OVER_BUDGET",
      `Total ₹${view.total} (including delivery and tax) is above the budget of ₹${statedBudget}.`,
      [`total ₹${view.total} > budget ₹${statedBudget}`],
      await safeAlternatives(profile, dishById.get(cart.items[0].dishId)!, statedBudget));
  }
  if (profile.defaultBudget != null && view.total > profile.defaultBudget && view.total <= 2000) {
    throw new CommerceError("OVER_BUDGET",
      `Total ₹${view.total} (including delivery and tax) is above your budget of ₹${profile.defaultBudget}.`,
      [`total ₹${view.total} > budget ₹${profile.defaultBudget}`],
      await safeAlternatives(profile, dishById.get(cart.items[0].dishId)!, profile.defaultBudget));
  }
  const confirmation = {
    id: randomUUID(), userId: user.id,
    cartHash: cartHash(user.id, cart, view.total, profile.address),
    total: view.total, highValue: view.total > 2000,
    expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    usedAt: null, createdAt: new Date().toISOString(),
  };
  await getStore().createConfirmation(confirmation);
  return {
    ...view,
    address: profile.address, city: profile.city,
    confirmation_id: confirmation.id,
    expires_at: confirmation.expiresAt,
    requires_extra_confirmation: confirmation.highValue,
    message: confirmation.highValue
      ? `This order is ₹${view.total}, above ₹2,000${profile.defaultBudget != null && view.total > profile.defaultBudget ? ` and above your default budget of ₹${profile.defaultBudget}` : ""}. Please confirm again explicitly before placing it.`
      : "Review the cart and confirm to place the order.",
  };
}

export async function placeOrder(user: User, confirmationId: string, confirmHighValue = false) {
  const profile = await requireProfile(user);
  const store = getStore();
  const confirmation = await store.getConfirmation(confirmationId);
  const invalid = (msg: string) => new CommerceError("CONFIRMATION_INVALID", msg);
  if (!confirmation || confirmation.userId !== user.id) throw invalid("That confirmation id is not valid for your account. Preview the order again.");
  if (confirmation.usedAt) throw invalid("That confirmation has already been used or was invalidated by a cart change. Preview the order again.");
  if (new Date(confirmation.expiresAt).getTime() < Date.now()) throw invalid("That confirmation has expired. Preview the order again.");

  const cart = await store.getCart(user.id);
  if (!cart.items.length || !cart.restaurantId) throw new CommerceError("CART_EMPTY", "Your cart is empty.");
  const view = await cartView(user, cart);
  if (cartHash(user.id, cart, view.total, profile.address) !== confirmation.cartHash) {
    throw invalid("Your cart changed after preview. Preview the order again to confirm the new total.");
  }
  // Re-validate everything at place time; never trust preview-time state.
  const r = restaurantById.get(cart.restaurantId)!;
  if (!r.isOpen) throw new CommerceError("RESTAURANT_CLOSED", `${r.name} is closed and cannot take orders.`);
  for (const item of cart.items) {
    const check = checkDishForUser(dishById.get(item.dishId)!, profile);
    if (!check.ok) throw new CommerceError(check.codes[0] ?? "GUARDRAIL_BLOCKED", check.reasons.join("; "), check.reasons);
  }
  if (view.total > 2000 && !confirmHighValue) {
    throw new CommerceError("HIGH_VALUE_CONFIRMATION_REQUIRED",
      `This order is ₹${view.total}, above ₹2,000. Confirm again explicitly to place it.`);
  }
  // Default budget is enforced unless the user explicitly re-confirmed a
  // high-value order (see previewOrder).
  if (profile.defaultBudget != null && view.total > profile.defaultBudget &&
      !(view.total > 2000 && confirmHighValue)) {
    throw new CommerceError("OVER_BUDGET", `Total ₹${view.total} is above your budget of ₹${profile.defaultBudget}.`);
  }

  const order: Order = {
    id: randomUUID(), userId: user.id, restaurantId: cart.restaurantId,
    items: cart.items.map((i) => ({ dishId: i.dishId, name: dishById.get(i.dishId)!.name,
      quantity: i.quantity, unitPrice: i.unitPrice })),
    subtotal: view.subtotal, deliveryFee: view.delivery_fee, tax: view.tax, total: view.total,
    address: profile.address, status: "PLACED",
    etaMinutes: view.eta_minutes ?? 30, placedAt: new Date().toISOString(),
  };
  await store.createOrder(order);
  await store.markConfirmationUsed(confirmation.id, new Date().toISOString());
  await store.saveCart({ userId: user.id, restaurantId: null, items: [], updatedAt: new Date().toISOString() });
  return publicOrder(order);
}

const LIFECYCLE: Array<{ status: OrderStatus; afterSeconds: number }> = [
  { status: "PLACED", afterSeconds: 0 },
  { status: "ACCEPTED", afterSeconds: 30 },
  { status: "PREPARING", afterSeconds: 90 },
  { status: "OUT_FOR_DELIVERY", afterSeconds: 240 },
  { status: "DELIVERED", afterSeconds: 480 },
];

export function derivedStatus(order: Order, now = Date.now()): OrderStatus {
  if (order.status === "CANCELLED" || order.status === "DELIVERED") return order.status;
  const elapsed = (now - new Date(order.placedAt).getTime()) / 1000;
  let status: OrderStatus = "PLACED";
  for (const step of LIFECYCLE) if (elapsed >= step.afterSeconds) status = step.status;
  return status;
}

export function publicOrder(order: Order) {
  const status = derivedStatus(order);
  const r = restaurantById.get(order.restaurantId);
  const elapsedMin = (Date.now() - new Date(order.placedAt).getTime()) / 60000;
  return {
    id: order.id, restaurant_id: order.restaurantId, restaurant_name: r?.name ?? order.restaurantId,
    items: order.items.map((i) => ({ dish_id: i.dishId, name: i.name, quantity: i.quantity,
      unit_price: i.unitPrice, line_total: i.unitPrice * i.quantity })),
    subtotal: order.subtotal, delivery_fee: order.deliveryFee, tax: order.tax, total: order.total,
    address: order.address, status, placed_at: order.placedAt,
    eta_minutes: order.etaMinutes,
    eta_remaining_minutes: status === "DELIVERED" || status === "CANCELLED"
      ? 0 : Math.max(1, Math.round(order.etaMinutes - elapsedMin)),
    timeline: LIFECYCLE.map((s) => ({
      status: s.status,
      at: new Date(new Date(order.placedAt).getTime() + s.afterSeconds * 1000).toISOString(),
      reached: status !== "CANCELLED" &&
        LIFECYCLE.findIndex((x) => x.status === status) >= LIFECYCLE.findIndex((x) => x.status === s.status),
    })),
  };
}

async function refreshOrderStatus(order: Order): Promise<Order> {
  const status = derivedStatus(order);
  if (status !== order.status) {
    await getStore().updateOrderStatus(order.id, status);
    order.status = status;
  }
  return order;
}

export async function trackOrder(user: User, orderId: string) {
  const order = await getStore().getOrder(orderId, user.id);
  if (!order) throw new CommerceError("ORDER_NOT_FOUND", "No order with that id on your account.");
  return publicOrder(await refreshOrderStatus(order));
}

export async function cancelOrder(user: User, orderId: string) {
  const order = await getStore().getOrder(orderId, user.id);
  if (!order) throw new CommerceError("ORDER_NOT_FOUND", "No order with that id on your account.");
  const status = derivedStatus(order);
  if (status !== "PLACED" && status !== "ACCEPTED") {
    throw new CommerceError("ORDER_NOT_CANCELLABLE",
      `This order is already ${status.toLowerCase().replace(/_/g, " ")} and can no longer be cancelled.`);
  }
  await getStore().updateOrderStatus(order.id, "CANCELLED");
  order.status = "CANCELLED";
  return publicOrder(order);
}

export async function listOrders(user: User) {
  const orders = await getStore().listOrders(user.id);
  const refreshed = await Promise.all(orders.map(refreshOrderStatus));
  return { orders: refreshed.map(publicOrder) };
}

export async function getProfileView(user: User) {
  const p = await requireProfile(user);
  return { email: user.email, name: user.name, address: p.address, city: p.city,
    diet: p.diet, allergens: p.allergens, default_budget: p.defaultBudget };
}
