import type { ApiTokenRecord, Cart, Confirmation, Order, Profile, User } from "../types";

/**
 * Persistence behind one interface.
 * - No DATABASE_URL  -> in-memory store (local dev, tests, evals). Data resets on restart.
 * - DATABASE_URL set -> Postgres store (Neon in production). Tables are created
 *   if missing on first use, matching lib/db/schema.ts.
 * The catalogue itself is bundled JSON (see lib/catalog.ts) in both modes.
 */
export interface Store {
  createUser(u: User): Promise<User | null>; // null if email exists
  getUserByEmail(email: string): Promise<User | null>;
  getUserById(id: string): Promise<User | null>;
  upsertProfile(p: Profile): Promise<Profile>;
  getProfile(userId: string): Promise<Profile | null>;
  createToken(t: ApiTokenRecord): Promise<void>;
  getTokenByHash(hash: string): Promise<ApiTokenRecord | null>;
  getCart(userId: string): Promise<Cart>;
  saveCart(cart: Cart): Promise<void>;
  createConfirmation(c: Confirmation): Promise<void>;
  getConfirmation(id: string): Promise<Confirmation | null>;
  latestConfirmation(userId: string): Promise<Confirmation | null>;
  markConfirmationUsed(id: string, usedAt: string): Promise<void>;
  invalidateConfirmations(userId: string): Promise<void>;
  createOrder(o: Order): Promise<void>;
  getOrder(id: string, userId: string): Promise<Order | null>;
  listOrders(userId: string): Promise<Order[]>;
  updateOrderStatus(id: string, status: Order["status"]): Promise<void>;
}
