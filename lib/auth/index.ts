import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { getStore } from "../store";
import type { User } from "../types";

/* Passwords: scrypt with per-user salt, stored as salt:hash (hex). */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}
export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

/* Web session: compact HMAC-signed token (HS256-style), httpOnly cookie. */
function secret(): string {
  return process.env.AUTH_SECRET ?? "dev-only-secret-change-in-production";
}
const b64 = (s: string) => Buffer.from(s).toString("base64url");

export function signSession(userId: string): string {
  const payload = b64(JSON.stringify({ sub: userId, exp: Date.now() + 7 * 24 * 3600 * 1000 }));
  const sig = createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}
export function verifySession(token: string | null | undefined): string | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = createHmac("sha256", secret()).update(payload).digest("base64url");
  if (sig.length !== expected.length ||
      !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (!data.sub || data.exp < Date.now()) return null;
    return String(data.sub);
  } catch { return null; }
}

/* MCP / API bearer tokens: shown once, only the SHA-256 hash is stored. */
export function newApiToken(): string {
  return `tg_${randomBytes(32).toString("base64url")}`;
}
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function userFromBearer(req: Request): Promise<User | null> {
  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const record = await getStore().getTokenByHash(hashToken(match[1].trim()));
  if (!record || record.revokedAt) return null;
  return getStore().getUserById(record.userId);
}

export async function userFromRequest(req: Request): Promise<User | null> {
  const bearer = await userFromBearer(req);
  if (bearer) return bearer;
  const cookie = req.headers.get("cookie") ?? "";
  const m = cookie.match(/(?:^|;\s*)tg_session=([^;]+)/);
  const userId = verifySession(m ? decodeURIComponent(m[1]) : null);
  return userId ? getStore().getUserById(userId) : null;
}

export const SESSION_COOKIE = "tg_session";
export function sessionCookieHeader(token: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 3600}${secure}`;
}
