import type { ApiTokenRecord, Cart, Confirmation, Order, Profile, User } from "../types";
import type { Store } from "./types";

export class MemoryStore implements Store {
  users = new Map<string, User>();
  profiles = new Map<string, Profile>();
  tokens = new Map<string, ApiTokenRecord>();
  carts = new Map<string, Cart>();
  confirmations = new Map<string, Confirmation>();
  orders = new Map<string, Order>();

  async createUser(u: User) {
    for (const existing of this.users.values()) if (existing.email === u.email) return null;
    this.users.set(u.id, u); return u;
  }
  async getUserByEmail(email: string) {
    for (const u of this.users.values()) if (u.email === email) return u;
    return null;
  }
  async getUserById(id: string) { return this.users.get(id) ?? null; }
  async upsertProfile(p: Profile) { this.profiles.set(p.userId, p); return p; }
  async getProfile(userId: string) { return this.profiles.get(userId) ?? null; }
  async createToken(t: ApiTokenRecord) { this.tokens.set(t.tokenHash, t); }
  async getTokenByHash(hash: string) { return this.tokens.get(hash) ?? null; }
  async getCart(userId: string): Promise<Cart> {
    return this.carts.get(userId) ?? { userId, restaurantId: null, items: [], updatedAt: new Date().toISOString() };
  }
  async saveCart(cart: Cart) { this.carts.set(cart.userId, structuredClone(cart)); }
  async createConfirmation(c: Confirmation) { this.confirmations.set(c.id, { ...c }); }
  async getConfirmation(id: string) { const c = this.confirmations.get(id); return c ? { ...c } : null; }
  async latestConfirmation(userId: string) {
    const list = [...this.confirmations.values()]
      .filter((c) => c.userId === userId && !c.usedAt)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return list[0] ? { ...list[0] } : null;
  }
  async markConfirmationUsed(id: string, usedAt: string) {
    const c = this.confirmations.get(id); if (c) c.usedAt = usedAt;
  }
  async invalidateConfirmations(userId: string) {
    for (const c of this.confirmations.values()) {
      if (c.userId === userId && !c.usedAt) c.usedAt = new Date().toISOString();
    }
  }
  async createOrder(o: Order) { this.orders.set(o.id, structuredClone(o)); }
  async getOrder(id: string, userId: string) {
    const o = this.orders.get(id);
    return o && o.userId === userId ? structuredClone(o) : null;
  }
  async listOrders(userId: string) {
    return [...this.orders.values()]
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.placedAt.localeCompare(a.placedAt))
      .map((o) => structuredClone(o));
  }
  async updateOrderStatus(id: string, status: Order["status"]) {
    const o = this.orders.get(id); if (o) o.status = status;
  }
}
