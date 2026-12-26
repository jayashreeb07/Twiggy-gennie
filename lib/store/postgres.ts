import { Pool } from "pg";
import { dishes, restaurants } from "../catalog";
import type { ApiTokenRecord, Cart, Confirmation, Order, Profile, User } from "../types";
import type { Store } from "./types";

/**
 * Postgres store (Neon in production). Raw parameterised SQL; tables are
 * created if missing on first use so a fresh Neon database works without a
 * separate migration step. Column layout matches lib/db/schema.ts.
 */
const DDL = `
CREATE TABLE IF NOT EXISTS restaurants (
  id text PRIMARY KEY, name text NOT NULL, city text NOT NULL, cuisine text NOT NULL,
  description_raw text NOT NULL, description_clean text NOT NULL,
  lat double precision NOT NULL, lng double precision NOT NULL,
  rating double precision NOT NULL, open_hours text NOT NULL,
  is_open boolean NOT NULL, price_band integer NOT NULL);
CREATE TABLE IF NOT EXISTS dishes (
  id text PRIMARY KEY, restaurant_id text NOT NULL, name text NOT NULL,
  veg_type text NOT NULL, jain_friendly boolean NOT NULL,
  spice_level integer NOT NULL, allergens text[] NOT NULL DEFAULT '{}',
  price integer NOT NULL, prep_minutes integer NOT NULL, rating double precision NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY, email text NOT NULL UNIQUE, password_hash text NOT NULL,
  name text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  address text NOT NULL DEFAULT '', city text NOT NULL,
  lat double precision NOT NULL, lng double precision NOT NULL,
  diet text NOT NULL DEFAULT 'veg', allergens text[] NOT NULL DEFAULT '{}',
  default_budget integer);
CREATE TABLE IF NOT EXISTS api_tokens (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE, label text NOT NULL DEFAULT 'mcp',
  created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz);
CREATE TABLE IF NOT EXISTS carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS cart_items (
  cart_id uuid NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  dish_id text NOT NULL, quantity integer NOT NULL, unit_price_snapshot integer NOT NULL);
CREATE TABLE IF NOT EXISTS confirmations (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_hash text NOT NULL, total integer NOT NULL, high_value boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL, used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text NOT NULL, items_snapshot jsonb NOT NULL,
  subtotal integer NOT NULL, delivery_fee integer NOT NULL, tax integer NOT NULL,
  total integer NOT NULL, address_snapshot text NOT NULL,
  status text NOT NULL DEFAULT 'PLACED', eta_minutes integer NOT NULL,
  placed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS order_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status text NOT NULL, at timestamptz NOT NULL DEFAULT now());
`;

type Row = Record<string, unknown>;
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));

export class PostgresStore implements Store {
  private pool: Pool;
  private ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 5 });
    this.ready = this.pool.query(DDL).then(() => this.seedCatalogIfNeeded());
  }

  /** Fresh Neon database: load the catalogue once so FK references resolve. */
  private async seedCatalogIfNeeded(): Promise<void> {
    const { rows } = await this.pool.query("SELECT count(*)::int AS n FROM dishes");
    if (rows[0].n >= dishes.length) return;
    for (const r of restaurants) {
      await this.pool.query(
        `INSERT INTO restaurants (id,name,city,cuisine,description_raw,description_clean,
           lat,lng,rating,open_hours,is_open,price_band)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (id) DO NOTHING`,
        [r.id, r.name, r.city, r.cuisine, r.descriptionRaw, r.descriptionClean,
         r.lat, r.lng, r.rating, r.openHours, r.isOpen, r.priceBand],
      );
    }
    const BATCH = 250;
    for (let i = 0; i < dishes.length; i += BATCH) {
      const batch = dishes.slice(i, i + BATCH);
      const values: string[] = []; const params: unknown[] = [];
      batch.forEach((d, j) => {
        const base = j * 10;
        values.push(`($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10})`);
        params.push(d.id, d.restaurantId, d.name, d.vegType, d.jainFriendly,
          d.spiceLevel, d.allergens, d.price, d.prepMinutes, d.rating);
      });
      await this.pool.query(
        `INSERT INTO dishes (id,restaurant_id,name,veg_type,jain_friendly,spice_level,
           allergens,price,prep_minutes,rating) VALUES ${values.join(",")}
         ON CONFLICT (id) DO NOTHING`,
        params as never[],
      );
    }
  }
  private async q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    await this.ready;
    const res = await this.pool.query(sql, params as never[]);
    return res.rows as T[];
  }

  async createUser(u: User) {
    const rows = await this.q(
      `INSERT INTO users (id,email,password_hash,name,created_at) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (email) DO NOTHING RETURNING id`,
      [u.id, u.email, u.passwordHash, u.name, u.createdAt],
    );
    return rows.length ? u : null;
  }
  async getUserByEmail(email: string) {
    const [r] = await this.q(`SELECT * FROM users WHERE email=$1`, [email]);
    return r ? this.toUser(r) : null;
  }
  async getUserById(id: string) {
    const [r] = await this.q(`SELECT * FROM users WHERE id=$1`, [id]);
    return r ? this.toUser(r) : null;
  }
  private toUser(r: Row): User {
    return { id: String(r.id), email: String(r.email), passwordHash: String(r.password_hash),
      name: (r.name as string) ?? null, createdAt: iso(r.created_at) };
  }
  async upsertProfile(p: Profile) {
    await this.q(
      `INSERT INTO profiles (user_id,address,city,lat,lng,diet,allergens,default_budget)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (user_id) DO UPDATE SET address=EXCLUDED.address, city=EXCLUDED.city,
         lat=EXCLUDED.lat, lng=EXCLUDED.lng, diet=EXCLUDED.diet,
         allergens=EXCLUDED.allergens, default_budget=EXCLUDED.default_budget`,
      [p.userId, p.address, p.city, p.lat, p.lng, p.diet, p.allergens, p.defaultBudget],
    );
    return p;
  }
  async getProfile(userId: string) {
    const [r] = await this.q(`SELECT * FROM profiles WHERE user_id=$1`, [userId]);
    if (!r) return null;
    return { userId: String(r.user_id), address: String(r.address), city: String(r.city),
      lat: Number(r.lat), lng: Number(r.lng), diet: r.diet as Profile["diet"],
      allergens: (r.allergens as string[]) ?? [],
      defaultBudget: r.default_budget == null ? null : Number(r.default_budget) };
  }
  async createToken(t: ApiTokenRecord) {
    await this.q(`INSERT INTO api_tokens (id,user_id,token_hash,label,created_at,revoked_at)
      VALUES ($1,$2,$3,$4,$5,$6)`, [t.id, t.userId, t.tokenHash, t.label, t.createdAt, t.revokedAt]);
  }
  async getTokenByHash(hash: string) {
    const [r] = await this.q(`SELECT * FROM api_tokens WHERE token_hash=$1`, [hash]);
    if (!r) return null;
    return { id: String(r.id), userId: String(r.user_id), tokenHash: String(r.token_hash),
      label: String(r.label), createdAt: iso(r.created_at),
      revokedAt: r.revoked_at ? iso(r.revoked_at) : null };
  }
  async getCart(userId: string): Promise<Cart> {
    const [c] = await this.q(`SELECT * FROM carts WHERE user_id=$1`, [userId]);
    if (!c) return { userId, restaurantId: null, items: [], updatedAt: new Date().toISOString() };
    const items = await this.q(`SELECT * FROM cart_items WHERE cart_id=$1`, [c.id]);
    return { userId, restaurantId: (c.restaurant_id as string) ?? null,
      updatedAt: iso(c.updated_at),
      items: items.map((i) => ({ dishId: String(i.dish_id), quantity: Number(i.quantity),
        unitPrice: Number(i.unit_price_snapshot) })) };
  }
  async saveCart(cart: Cart) {
    const [c] = await this.q(
      `INSERT INTO carts (user_id,restaurant_id,updated_at) VALUES ($1,$2,$3)
       ON CONFLICT (user_id) DO UPDATE SET restaurant_id=EXCLUDED.restaurant_id,
         updated_at=EXCLUDED.updated_at RETURNING id`,
      [cart.userId, cart.restaurantId, cart.updatedAt],
    );
    await this.q(`DELETE FROM cart_items WHERE cart_id=$1`, [c.id]);
    for (const i of cart.items) {
      await this.q(`INSERT INTO cart_items (cart_id,dish_id,quantity,unit_price_snapshot)
        VALUES ($1,$2,$3,$4)`, [c.id, i.dishId, i.quantity, i.unitPrice]);
    }
  }
  async createConfirmation(c: Confirmation) {
    await this.q(`INSERT INTO confirmations (id,user_id,cart_hash,total,high_value,expires_at,used_at,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [c.id, c.userId, c.cartHash, c.total, c.highValue, c.expiresAt, c.usedAt, c.createdAt]);
  }
  private toConfirmation(r: Row): Confirmation {
    return { id: String(r.id), userId: String(r.user_id), cartHash: String(r.cart_hash),
      total: Number(r.total), highValue: Boolean(r.high_value), expiresAt: iso(r.expires_at),
      usedAt: r.used_at ? iso(r.used_at) : null, createdAt: iso(r.created_at) };
  }
  async getConfirmation(id: string) {
    const [r] = await this.q(`SELECT * FROM confirmations WHERE id=$1`, [id]);
    return r ? this.toConfirmation(r) : null;
  }
  async latestConfirmation(userId: string) {
    const [r] = await this.q(
      `SELECT * FROM confirmations WHERE user_id=$1 AND used_at IS NULL
       ORDER BY created_at DESC LIMIT 1`, [userId]);
    return r ? this.toConfirmation(r) : null;
  }
  async markConfirmationUsed(id: string, usedAt: string) {
    await this.q(`UPDATE confirmations SET used_at=$2 WHERE id=$1`, [id, usedAt]);
  }
  async invalidateConfirmations(userId: string) {
    await this.q(`UPDATE confirmations SET used_at=now() WHERE user_id=$1 AND used_at IS NULL`, [userId]);
  }
  async createOrder(o: Order) {
    await this.q(`INSERT INTO orders (id,user_id,restaurant_id,items_snapshot,subtotal,delivery_fee,
        tax,total,address_snapshot,status,eta_minutes,placed_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [o.id, o.userId, o.restaurantId, JSON.stringify(o.items), o.subtotal, o.deliveryFee,
       o.tax, o.total, o.address, o.status, o.etaMinutes, o.placedAt]);
    await this.q(`INSERT INTO order_events (order_id,status,at) VALUES ($1,$2,$3)`,
      [o.id, o.status, o.placedAt]);
  }
  private toOrder(r: Row): Order {
    return { id: String(r.id), userId: String(r.user_id), restaurantId: String(r.restaurant_id),
      items: r.items_snapshot as Order["items"], subtotal: Number(r.subtotal),
      deliveryFee: Number(r.delivery_fee), tax: Number(r.tax), total: Number(r.total),
      address: String(r.address_snapshot), status: r.status as Order["status"],
      etaMinutes: Number(r.eta_minutes), placedAt: iso(r.placed_at) };
  }
  async getOrder(id: string, userId: string) {
    const [r] = await this.q(`SELECT * FROM orders WHERE id=$1 AND user_id=$2`, [id, userId]);
    return r ? this.toOrder(r) : null;
  }
  async listOrders(userId: string) {
    const rows = await this.q(`SELECT * FROM orders WHERE user_id=$1 ORDER BY placed_at DESC`, [userId]);
    return rows.map((r) => this.toOrder(r));
  }
  async updateOrderStatus(id: string, status: Order["status"]) {
    await this.q(`UPDATE orders SET status=$2 WHERE id=$1`, [id, status]);
    await this.q(`INSERT INTO order_events (order_id,status) VALUES ($1,$2)`, [id, status]);
  }
}
