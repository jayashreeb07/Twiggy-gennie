import type { Diet, Dish, Profile } from "../types";

export const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: "peanut", peanuts: "peanut", groundnut: "peanut", groundnuts: "peanut",
  dairy: "dairy", milk: "dairy", lactose: "dairy", cheese: "dairy", paneer: "dairy",
  gluten: "gluten", wheat: "gluten",
  soy: "soy", soya: "soy", tofu: "soy",
  egg: "egg", eggs: "egg",
  shellfish: "shellfish", prawn: "shellfish", prawns: "shellfish",
  shrimp: "shellfish", crab: "shellfish",
  tree_nut: "tree_nut", "tree nut": "tree_nut", "tree nuts": "tree_nut",
  almond: "tree_nut", cashew: "tree_nut", walnut: "tree_nut", pistachio: "tree_nut",
};

export function normalizeAllergen(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/-/g, "_");
  return ALLERGEN_ALIASES[key] ?? ALLERGEN_ALIASES[key.replace(/_/g, " ")] ?? key;
}
export function normalizeAllergens(list: string[]): string[] {
  return [...new Set(list.map(normalizeAllergen))];
}

/** Dish-name keywords that imply an allergen even if the allergen list omits it. */
const NAME_ALLERGEN_KEYWORDS: Record<string, string[]> = {
  peanut: ["peanut"],
  dairy: ["paneer", "cheese", "butter", "cream", "milk", "curd", "yogurt", "yoghurt", "ghee", "rasmalai", "custard", "kulfi", "makhani"],
  gluten: ["wheat", "bread", "pasta", "paratha", "bhature", "puri", "naan", "roti", "brownie", "cake"],
  soy: ["soy", "tofu", "manchurian"],
  egg: ["egg", "omelette", "omelet"],
  shellfish: ["prawn", "shrimp", "crab", "lobster"],
  tree_nut: ["almond", "cashew", "walnut", "pistachio", "badam", "kaju"],
};

export function dishAllergens(dish: Dish): string[] {
  const set = new Set(normalizeAllergens(dish.allergens));
  const name = dish.name.toLowerCase();
  for (const [allergen, keywords] of Object.entries(NAME_ALLERGEN_KEYWORDS)) {
    if (keywords.some((k) => name.includes(k))) set.add(allergen);
  }
  if (dish.vegType === "egg") set.add("egg");
  return [...set];
}

export function dietAllows(diet: Diet, dish: Dish): boolean {
  switch (diet) {
    case "veg": return dish.vegType === "veg";
    case "jain": return dish.vegType === "veg" && dish.jainFriendly;
    case "eggetarian": return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg": return true;
  }
}

export interface DishCheck { ok: boolean; reasons: string[]; codes: string[]; }

export function checkDishForUser(
  dish: Dish,
  profile: Pick<Profile, "diet" | "allergens">,
  extraAllergens: string[] = [],
): DishCheck {
  const reasons: string[] = []; const codes: string[] = [];
  if (!dietAllows(profile.diet, dish)) {
    codes.push("DIET_BLOCKED");
    reasons.push(
      profile.diet === "jain"
        ? `${dish.name} is not Jain-friendly`
        : `${dish.name} does not fit a ${profile.diet} diet`,
    );
  }
  const userAllergens = normalizeAllergens([...profile.allergens, ...extraAllergens]);
  const present = dishAllergens(dish);
  for (const a of userAllergens) {
    if (present.includes(a)) {
      codes.push("ALLERGEN_BLOCKED");
      reasons.push(`${dish.name} contains ${a.replace("_", " ")}`);
    }
  }
  return { ok: reasons.length === 0, reasons, codes };
}
