import { randomUUID } from "node:crypto";
import { CITY_CENTROIDS } from "./catalog";
import { hashPassword, hashToken, newApiToken } from "./auth";
import { normalizeAllergens } from "./commerce/guardrails";
import { getStore } from "./store";
import type { Diet, Profile, User } from "./types";

export function profileFor(userId: string, input: {
  city: string; address?: string; diet: Diet; allergens?: string[];
  budget?: number | null; lat?: number; lng?: number;
}): Profile {
  const centroid = CITY_CENTROIDS[input.city] ?? CITY_CENTROIDS.Bengaluru;
  return {
    userId, city: input.city,
    address: input.address?.trim() || `Home, ${input.city}`,
    lat: input.lat ?? centroid.lat, lng: input.lng ?? centroid.lng,
    diet: input.diet, allergens: normalizeAllergens(input.allergens ?? []),
    defaultBudget: input.budget ?? null,
  };
}

export async function createUserWithProfile(input: {
  email: string; password: string; name?: string; city: string;
  address?: string; diet: Diet; allergens?: string[]; budget?: number | null;
}): Promise<User | null> {
  const user: User = {
    id: randomUUID(), email: input.email.toLowerCase(),
    passwordHash: hashPassword(input.password), name: input.name ?? null,
    createdAt: new Date().toISOString(),
  };
  const created = await getStore().createUser(user);
  if (!created) return null;
  await getStore().upsertProfile(profileFor(user.id, input));
  return user;
}

/** Creates a fresh eval user + MCP bearer token (the required contract). */
export async function createEvalUser(input: {
  diet: Diet; allergens?: string[]; city: string; budget?: number;
}): Promise<{ token: string; user: User }> {
  const user = await createUserWithProfile({
    email: `eval-${randomUUID()}@twiggy.local`,
    password: randomUUID(), name: "Eval user",
    city: input.city, diet: input.diet,
    allergens: input.allergens ?? [], budget: input.budget ?? null,
    address: `Eval address, ${input.city}`,
  });
  if (!user) throw new Error("eval user creation failed");
  const token = newApiToken();
  await getStore().createToken({
    id: randomUUID(), userId: user.id, tokenHash: hashToken(token),
    label: "eval", createdAt: new Date().toISOString(), revokedAt: null,
  });
  return { token, user };
}

export async function issueApiToken(user: User, label = "mcp"): Promise<string> {
  const token = newApiToken();
  await getStore().createToken({
    id: randomUUID(), userId: user.id, tokenHash: hashToken(token),
    label, createdAt: new Date().toISOString(), revokedAt: null,
  });
  return token;
}
