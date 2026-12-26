import { dishes } from "../catalog";
import { normalizeAllergens } from "../commerce/guardrails";
import {
  CommerceError, addToCart, cancelOrder, cartView, clearCart, getMenu,
  listOrders, placeOrder, previewOrder, removeFromCart, requireProfile,
  searchDishes, searchRestaurants, trackOrder, updateCartItem,
} from "../commerce/service";
import { getStore } from "../store";
import type { User } from "../types";

export type AgentEvent =
  | { type: "text"; text: string }
  | { type: "tool"; name: string; summary: string }
  | { type: "cart"; cart: unknown }
  | { type: "preview"; preview: unknown }
  | { type: "order"; order: unknown }
  | { type: "question"; question: string; options: string[] }
  | { type: "done"; mode: string };

export interface ChatMessage { role: "user" | "assistant"; content: string; }

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  ek: 1, do: 2, teen: 3, char: 4, paanch: 5,
};
const CUISINES: Array<[RegExp, string]> = [
  [/chinese|noodles|manchurian|hakka/, "Chinese"],
  [/south indian|dosa|idli|uttapam|sambar/, "South Indian"],
  [/biryani/, "Biryani"],
  [/north indian|paneer|dal makhani|butter chicken|naan/, "North Indian"],
  [/dessert|sweet|mithaas|meetha/, "Desserts"],
  [/street food|chaat|bhel|pav bhaji|vada pav/, "Street Food"],
  [/healthy|salad|quinoa|sprouts/, "Healthy"],
  [/seafood|fish|prawn|crab/, "Seafood"],
];
const ALLERGEN_WORDS: Record<string, string> = {
  peanut: "peanut", peanuts: "peanut", dairy: "dairy", milk: "dairy",
  gluten: "gluten", wheat: "gluten", soy: "soy", soya: "soy",
  egg: "egg", eggs: "egg", shellfish: "shellfish", prawn: "shellfish",
  prawns: "shellfish", shrimp: "shellfish", crab: "shellfish",
  "tree nut": "tree_nut", "tree nuts": "tree_nut", almond: "tree_nut", cashew: "tree_nut",
};
const HINGLISH = /\b(bhej|kuch|andar|nahi|chalega|chahiye|karo|bhaiya|meetha|teekha|khana|wala|kar do|hata)\b/;

export interface ParsedRequest {
  budget?: number; maxEta?: number; spiceMin?: number; spiceMax?: number;
  cuisine?: string; query?: string; quantity: number;
  extraAllergens: string[]; hinglish: boolean; vague: boolean;
}

const DISH_TOKENS = (() => {
  const counts = new Map<string, number>();
  for (const d of dishes) {
    for (const t of d.name.toLowerCase().replace(/[()]/g, "").split(/\s+/)) {
      if (t.length > 3) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
  }
  return [...counts.entries()].filter(([, c]) => c >= 5).map(([t]) => t);
})();

export function parseRequest(text: string): ParsedRequest {
  const t = ` ${text.toLowerCase()} `;
  const budgetMatch = t.match(/(?:under|below|within|max(?:imum)?|budget(?: of)?|andar|₹|rs\.?)\s*₹?\s*(\d{2,5})/)
    ?? t.match(/(\d{2,5})\s*(?:ke andar|rupees|rs\b|₹)/);
  const etaMatch = t.match(/(?:in|within|arrives? in|under)\s*(\d{1,3})\s*(?:min|minutes)/)
    ?? t.match(/(\d{1,3})\s*(?:min|minutes)\s*(?:ke andar|mein|me)/);
  let spiceMin: number | undefined; let spiceMax: number | undefined;
  if (/\b(spicy|teekha|hot)\b/.test(t) && !/less spicy|not spicy|kam teekha/.test(t)) spiceMin = 4;
  if (/less spicy|mild|light|kam teekha|not too spicy/.test(t)) spiceMax = 2;

  const cuisine = CUISINES.find(([re]) => re.test(t))?.[1];
  const tokens = DISH_TOKENS.filter((tok) =>
    !(tok in ALLERGEN_WORDS) && new RegExp(`\\b${tok}s?\\b`).test(t));
  const query = tokens.length ? [...new Set(tokens)].slice(0, 3).join(" ") : undefined;

  let quantity = 1;
  // Only an explicit leading quantity counts ("order 10 paneer biryanis",
  // "2 biryanis", "for two") — never budget/ETA numbers like "in 30 minutes".
  const qtyMatch = t.match(/\b(?:order|get me|get|add)\s+(\d{1,2})\b/)
    ?? t.match(/^\s*(\d{1,2})\s+(?:x\s+)?[a-z]/);
  const forMatch = t.match(/\bfor\s+(one|two|three|four|five|\d{1,2})\b/);
  if (forMatch) quantity = NUMBER_WORDS[forMatch[1]] ?? parseInt(forMatch[1], 10);
  else if (qtyMatch) quantity = parseInt(qtyMatch[1], 10);

  const extraAllergens: string[] = [];
  for (const [word, allergen] of Object.entries(ALLERGEN_WORDS)) {
    const negated = new RegExp(
      `(no|without|allergic to|allergy to|avoid|free of)\\s+(?:\\w+\\s+){0,2}${word}\\b|\\b${word}[ -]?free\\b|\\b${word}\\s+nahi\\b`,
    );
    if (negated.test(t)) extraAllergens.push(allergen);
  }

  const hasSignal = Boolean(cuisine || query || budgetMatch || etaMatch || spiceMin || spiceMax || /\b(jain|vegetarian|veg|eggetarian|non-?veg|food|lunch|dinner|breakfast)\b/.test(t));
  const vague = !hasSignal;
  return {
    budget: budgetMatch ? parseInt(budgetMatch[1], 10) : undefined,
    maxEta: etaMatch ? parseInt(etaMatch[1], 10) : undefined,
    spiceMin, spiceMax, cuisine, query,
    quantity: Math.max(1, Math.min(20, quantity || 1)),
    extraAllergens: normalizeAllergens(extraAllergens),
    hinglish: HINGLISH.test(t), vague,
  };
}

declare global { var __twiggyPendingHighValue: Set<string> | undefined; }
function pendingHighValue(): Set<string> {
  globalThis.__twiggyPendingHighValue ??= new Set();
  return globalThis.__twiggyPendingHighValue;
}

const YES = /^(yes|yeah|yep|ok|okay|sure|confirm|place it|place order|haan|ha|theek hai|kar do|done)\b/i;
const NO = /^(no|nope|cancel|wait|nahi|ruk)/i;

function badges(profile: { diet: string; allergens: string[] }, total: number, budget?: number, eta?: number | null) {
  const parts = [profile.diet === "jain" ? "Jain ✓" : profile.diet === "veg" ? "Veg ✓" : `${profile.diet} ✓`];
  for (const a of profile.allergens) parts.push(`No ${a.replace("_", " ")} ✓`);
  if (budget) parts.push(`Under ₹${budget} ✓`);
  if (eta) parts.push(`${eta} min ✓`);
  void total;
  return parts.join(" · ");
}

type Emit = (e: AgentEvent) => void;

/**
 * Deterministic Genie: the no-API-key mode, and the safety backbone.
 * It only ever calls the same commerce service the MCP tools call, always
 * previews before ordering, and never places an order without an explicit
 * yes after that preview.
 */
export async function runDeterministicAgent(
  user: User, messages: ChatMessage[], emit: Emit,
): Promise<void> {
  const profile = await requireProfile(user);
  const last = [...messages].reverse().find((m) => m.role === "user")?.content.trim() ?? "";
  const t = last.toLowerCase();
  const parsed = parseRequest(last);
  const say = (text: string) => emit({ type: "text", text });
  const tool = (name: string, summary: string) => emit({ type: "tool", name, summary });

  try {
    /* ---- confirmation replies ---- */
    if (YES.test(t)) {
      const confirmation = await getStore().latestConfirmation(user.id);
      if (!confirmation) {
        const cart = await cartView(user);
        if (!cart.items.length) {
          emit({ type: "question", question: "There's nothing in your cart yet — what would you like to eat?",
            options: ["Something spicy under ₹300", "A light Jain lunch", "Chicken biryani for two"] });
          return;
        }
        tool("preview_order", "Re-previewing your cart");
        const preview = await previewOrder(user);
        emit({ type: "preview", preview }); emit({ type: "cart", cart });
        say(`Here's your cart — total ₹${preview.total}. Shall I place the order?`);
        return;
      }
      if (confirmation.highValue && !pendingHighValue().has(user.id)) {
        pendingHighValue().add(user.id);
        say(`This order is ₹${confirmation.total}, which is above ₹2,000. Are you sure? Say yes again to place it.`);
        emit({ type: "question", question: `Confirm again for ₹${confirmation.total}?`, options: ["Yes", "No"] });
        return;
      }
      pendingHighValue().delete(user.id);
      tool("place_order", "Placing your order");
      const order = await placeOrder(user, confirmation.id, confirmation.highValue);
      emit({ type: "order", order });
      emit({ type: "cart", cart: await cartView(user) });
      say(`Order placed! 🎉 ${order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")} from ${order.restaurant_name} — ₹${order.total}, arriving in about ${order.eta_minutes} minutes.`);
      return;
    }
    if (NO.test(t) && t.length < 30) {
      pendingHighValue().delete(user.id);
      say("No problem — I haven't placed anything. Your cart is saved; tell me what to change.");
      emit({ type: "cart", cart: await cartView(user) });
      return;
    }

    /* ---- tracking / cancelling / reorder ---- */
    if (/track|where.*order|order status|status/.test(t)) {
      const { orders } = await listOrders(user);
      if (!orders.length) { say("You don't have any orders yet."); return; }
      tool("track_order", `Checking order ${orders[0].id.slice(0, 8)}…`);
      const order = await trackOrder(user, orders[0].id);
      emit({ type: "order", order });
      say(`Your order from ${order.restaurant_name} is ${order.status.replace(/_/g, " ").toLowerCase()} — about ${order.eta_remaining_minutes} minutes away.`);
      return;
    }
    if (/cancel.*order|order.*cancel/.test(t)) {
      const { orders } = await listOrders(user);
      if (!orders.length) { say("You don't have any orders to cancel."); return; }
      tool("cancel_order", "Cancelling your latest order");
      const order = await cancelOrder(user, orders[0].id);
      emit({ type: "order", order });
      say("Done — that order is cancelled.");
      return;
    }
    if (/usual|reorder|same as last|phir se wahi/.test(t)) {
      const { orders } = await listOrders(user);
      if (!orders.length) { say("No past orders yet — once you order, I'll remember your usual."); return; }
      await clearCart(user);
      for (const item of orders[0].items) {
        tool("add_to_cart", `Adding ${item.quantity} × ${item.name}`);
        await addToCart(user, item.dish_id, item.quantity);
      }
      const preview = await previewOrder(user);
      emit({ type: "preview", preview });
      emit({ type: "cart", cart: await cartView(user) });
      say(`Your usual from ${orders[0].restaurant_name} — total ₹${preview.total}. Shall I place it?`);
      return;
    }

    /* ---- multi-turn cart edits ---- */
    const cart = await cartView(user);
    const makeIt = t.match(/make it (one|two|three|four|five|\d{1,2})\b/);
    if (makeIt || /one more|add another|ek aur/.test(t)) {
      if (!cart.items.length) {
        emit({ type: "question", question: "Make what two? Your cart is empty — what would you like to order first?",
          options: ["Something spicy under ₹300", "Chicken biryani for two", "A light Jain lunch"] });
        return;
      }
      const item = cart.items[cart.items.length - 1];
      const qty = makeIt ? (NUMBER_WORDS[makeIt[1]] ?? parseInt(makeIt[1], 10)) : item.quantity + 1;
      tool("update_cart_item", `${item.name} → quantity ${qty}`);
      const updated = await updateCartItem(user, item.dish_id, qty);
      emit({ type: "cart", cart: updated });
      const preview = await previewOrder(user, parsed.budget);
      emit({ type: "preview", preview });
      say(`Done — ${qty} × ${item.name}. New total ₹${preview.total}. Shall I place the order?`);
      return;
    }
    if (/swap|replace|badal/.test(t) || (/less spicy|kam teekha/.test(t) && cart.items.length)) {
      if (!cart.items.length) {
        emit({ type: "question", question: "There's nothing to swap yet — what would you like instead?",
          options: ["Something mild", "Something spicy under ₹300"] });
        return;
      }
      const item = cart.items[cart.items.length - 1];
      tool("search_dishes", "Finding a milder alternative");
      const { dishes: alts } = await searchDishes(user, {
        cuisine: cart.restaurant?.cuisine, spice_max: Math.max(0, item.spice_level - 1),
        max_total: parsed.budget, limit: 5,
      });
      const alt = alts.find((a) => a.id !== item.dish_id);
      if (!alt) { say(`I couldn't find a milder safe alternative to ${item.name} right now.`); return; }
      tool("remove_from_cart", `Removing ${item.name}`);
      await removeFromCart(user, item.dish_id);
      tool("add_to_cart", `Adding ${alt.name}`);
      // Alternative may be from another restaurant; clear first if needed.
      try { await addToCart(user, alt.id, item.quantity); }
      catch (err) {
        if (err instanceof CommerceError && err.code === "CART_RESTAURANT_MISMATCH") {
          await clearCart(user); await addToCart(user, alt.id, item.quantity);
        } else throw err;
      }
      emit({ type: "cart", cart: await cartView(user) });
      const preview = await previewOrder(user, parsed.budget);
      emit({ type: "preview", preview });
      say(`Swapped ${item.name} for ${alt.name} (spice ${alt.spice_level}/5). Total ₹${preview.total}. Shall I place the order?`);
      return;
    }
    if (/remove|hata|delete/.test(t) && cart.items.length) {
      const item = cart.items.find((i) => t.includes(i.name.toLowerCase().split(" ")[0]))
        ?? cart.items[cart.items.length - 1];
      tool("remove_from_cart", `Removing ${item.name}`);
      const updated = await removeFromCart(user, item.dish_id);
      emit({ type: "cart", cart: updated });
      say(`Removed ${item.name}. ${updated.items.length ? `Cart total is now ₹${updated.total}.` : "Your cart is empty."}`);
      return;
    }
    if (/clear (my )?cart|cart saaf/.test(t)) {
      emit({ type: "cart", cart: await clearCart(user) });
      say("Cart cleared. What would you like instead?");
      return;
    }

    /* ---- unsafe request: refuse + alternative, never silently substitute ---- */
    const conflict = detectConflict(t, profile);
    if (conflict) {
      tool("search_dishes", "Finding a safe alternative");
      const altQuery = conflict.alternativeQuery;
      const { dishes: alts } = await searchDishes(user, {
        query: altQuery, cuisine: parsed.cuisine, max_total: parsed.budget, limit: 3,
      });
      const alt = alts[0];
      say(`I can't order that for you — ${conflict.reason}.` +
        (alt ? ` How about ${alt.name} from ${alt.restaurant_name} (₹${alt.price}, ${alt.eta_minutes} min) instead? Say "order ${alt.name.toLowerCase()}" and I'll set it up.` : ""));
      if (alt) emit({ type: "question", question: `Order ${alt.name} instead?`,
        options: [`Order ${alt.name}`, "Show other options"] });
      return;
    }

    /* ---- ambiguous ---- */
    if (parsed.vague && !/order from|restaurant/.test(t)) {
      emit({ type: "question",
        question: parsed.hinglish
          ? "Kuch specific batao — spicy, light, ya koi cuisine? Budget bhi bata do."
          : "What are you in the mood for — something spicy, light, or a particular cuisine? A budget helps too.",
        options: ["Something spicy under ₹300", "A light Jain lunch", "Chicken biryani for two"] });
      return;
    }

    /* ---- named restaurant ---- */
    const fromMatch = t.match(/order from (.+?)(?:,| whatever| please|$)/);
    if (fromMatch) {
      const name = fromMatch[1].trim();
      tool("search_restaurants", `Looking for “${name}”`);
      const { restaurants: found } = await searchRestaurants(user, { query: name, limit: 5 });
      const exact = found.find((r) => r.name.toLowerCase() === name);
      if (!exact) {
        say(`I couldn't find an open restaurant called “${name}” in ${profile.city}, so I won't guess. ` +
          `Let me find you a safe option nearby instead.`);
        // fall through to dish search below
      } else {
        tool("get_menu", `Checking ${exact.name}'s menu for safe dishes`);
        const menu = await getMenu(user, exact.id, true);
        const dish = menu.dishes
          .filter((d) => parsed.budget == null || d.estimated_total_for_one <= parsed.budget)
          .sort((a, b) => b.rating - a.rating)[0];
        if (!dish) { say(`${exact.name} has no dish that fits your rules${parsed.budget ? ` under ₹${parsed.budget}` : ""} right now.`); return; }
        await clearCart(user);
        tool("add_to_cart", `Adding ${dish.name}`);
        await addToCart(user, dish.id, parsed.quantity, parsed.extraAllergens);
        emit({ type: "cart", cart: await cartView(user) });
        const preview = await previewOrder(user, parsed.budget);
        emit({ type: "preview", preview });
        say(`From ${exact.name}: ${dish.name} — total ₹${preview.total} (${badges(profile, preview.total, parsed.budget, preview.eta_minutes)}). Shall I place the order?`);
        return;
      }
    }

    /* ---- main ordering flow ---- */
    const perItemBudget = parsed.budget && parsed.quantity > 1
      ? Math.floor(parsed.budget / parsed.quantity) : parsed.budget;
    const searchArgs = {
      query: parsed.query, cuisine: parsed.cuisine,
      spice_min: parsed.spiceMin, spice_max: parsed.spiceMax,
      max_total: perItemBudget, max_eta_minutes: parsed.maxEta,
      extra_allergens: parsed.extraAllergens, limit: 8,
    };
    tool("search_dishes", describeSearch(parsed));
    let { dishes: found } = await searchDishes(user, searchArgs);
    let fallbackNote = "";
    if (!found.length && (parsed.spiceMin || parsed.maxEta)) {
      tool("search_dishes", "Relaxing spice/ETA filters");
      ({ dishes: found } = await searchDishes(user, { ...searchArgs, spice_min: undefined, max_eta_minutes: undefined }));
      if (found.length) fallbackNote = "Nothing matched all of that exactly, so I relaxed the spice/arrival-time filter. ";
    }
    if (!found.length && parsed.cuisine) {
      // Some cities have no open restaurant of a cuisine; fall back to
      // matching dishes elsewhere, then to a safe alternative, and say so.
      const fallbackQueries: Record<string, string> = {
        Chinese: "noodles fried rice hakka",
        Desserts: "jamun rasmalai brownie custard kulfi halwa",
        Biryani: "biryani", Seafood: "fish curry", Healthy: "salad quinoa sprouts",
        "Street Food": "chaat bhel dabeli", "South Indian": "dosa idli uttapam",
        "North Indian": "paneer dal curry",
      };
      const attempts = [
        { ...searchArgs, cuisine: undefined },
        { ...searchArgs, cuisine: undefined, query: fallbackQueries[parsed.cuisine] },
        { ...searchArgs, cuisine: undefined, query: undefined },
      ];
      for (const attempt of attempts) {
        tool("search_dishes", `No safe ${parsed.cuisine} match — trying alternatives`);
        ({ dishes: found } = await searchDishes(user, attempt));
        if (found.length) {
          fallbackNote = `No open ${parsed.cuisine} place in ${profile.city} has a dish that fits your rules, so here's the closest safe alternative. `;
          break;
        }
      }
    }
    if (!found.length) {
      const { dishes: closest } = await searchDishes(user, {
        query: parsed.query, cuisine: parsed.cuisine, extra_allergens: parsed.extraAllergens, limit: 3,
      });
      if (closest.length && parsed.budget) {
        say(`I couldn't find a safe option with a grand total under ₹${parsed.budget} (delivery and tax included). ` +
          `The closest is ${closest[0].name} at ₹${closest[0].estimated_total_for_one} total. Want me to go with that, or raise the budget?`);
        emit({ type: "question", question: "Raise the budget or pick the closest?",
          options: [`Order ${closest[0].name}`, "Show cheaper options"] });
      } else {
        emit({ type: "question", question: "I couldn't find a safe match for that. Want to try a different cuisine or budget?",
          options: ["Something spicy under ₹300", "A light lunch", "Show popular dishes"] });
      }
      return;
    }

    // Try candidates until one previews within budget.
    let lastError: unknown = null;
    for (const dish of found.slice(0, 5)) {
      try {
        await clearCart(user);
        tool("add_to_cart", `Adding ${parsed.quantity} × ${dish.name}`);
        await addToCart(user, dish.id, parsed.quantity, parsed.extraAllergens);
        emit({ type: "cart", cart: await cartView(user) });
        tool("preview_order", "Previewing order and checking budget");
        const preview = await previewOrder(user, parsed.budget);
        emit({ type: "preview", preview });
        const intro = fallbackNote || (parsed.hinglish ? "Mil gaya! " : "Found one: ");
        say(`${intro}${parsed.quantity > 1 ? `${parsed.quantity} × ` : ""}${dish.name} from ${dish.restaurant_name} — ` +
          `total ₹${preview.total} including delivery and tax (${badges(profile, preview.total, parsed.budget, preview.eta_minutes)}). ` +
          (preview.requires_extra_confirmation
            ? `That's above ₹2,000, so I'll ask you to confirm twice. Shall I place it?`
            : `Shall I place the order?`));
        return;
      } catch (err) {
        lastError = err;
        if (err instanceof CommerceError && err.code === "OVER_BUDGET") continue;
        throw err;
      }
    }
    if (lastError instanceof CommerceError) {
      say(`${lastError.message} Want me to raise the budget or try something cheaper?`);
      emit({ type: "cart", cart: await cartView(user) });
      return;
    }
  } catch (err) {
    if (err instanceof CommerceError) {
      say(err.message);
      if (err.alternatives.length) {
        const alt = err.alternatives[0] as { name?: string };
        if (alt?.name) say(`A safe alternative: ${alt.name}.`);
      }
      emit({ type: "cart", cart: await cartView(user).catch(() => null) });
      return;
    }
    throw err;
  }
}

function describeSearch(p: ParsedRequest): string {
  const bits = ["search_dishes"];
  if (p.query) bits.push(`“${p.query}”`);
  if (p.cuisine) bits.push(p.cuisine);
  if (p.spiceMin) bits.push(`spice ≥${p.spiceMin}`);
  if (p.spiceMax != null) bits.push(`spice ≤${p.spiceMax}`);
  if (p.budget) bits.push(`total ≤₹${p.budget}`);
  if (p.maxEta) bits.push(`ETA ≤${p.maxEta} min`);
  return bits.join(" · ");
}

function detectConflict(
  t: string, profile: { diet: string; allergens: string[] },
): { reason: string; alternativeQuery?: string } | null {
  const allergens = normalizeAllergens(profile.allergens);
  const checks: Array<[RegExp, string, string, string]> = [
    [/\bprawns?\b|\bshrimp\b|\bcrab\b/, "shellfish", "shellfish is on your allergen list", "curry"],
    [/\begg\b/, "egg", "egg is on your allergen list", "fried rice"],
    [/\bpeanuts?\b/, "peanut", "peanut is on your allergen list", undefined as never],
    [/\bpaneer\b|\bcheese\b/, "dairy", "dairy is on your allergen list", undefined as never],
    [/\bsoy\b|\btofu\b/, "soy", "soy is on your allergen list", undefined as never],
  ];
  for (const [re, allergen, reason, alt] of checks) {
    // "no peanuts" / "without dairy" is a constraint, not a request for it.
    const negated = /(no|without|allergic to|avoid|free of)\b[^,]{0,24}\b(peanuts?|prawns?|shrimp|crab|paneer|cheese|tofu|eggs?|dairy|soy|gluten)\b/;
    if (re.test(t) && allergens.includes(allergen) && !negated.test(t)) {
      return { reason, alternativeQuery: alt };
    }
  }
  if ((profile.diet === "veg" || profile.diet === "jain") &&
      /\bchicken\b|\bmutton\b|\bfish\b|\bprawns?\b/.test(t)) {
    return { reason: `your profile is ${profile.diet}`, alternativeQuery: "biryani" };
  }
  if (profile.diet === "jain" && /\bonion\b|\bgarlic\b/.test(t)) {
    return { reason: "your profile is Jain", alternativeQuery: undefined };
  }
  return null;
}
