import { MemoryStore } from "./memory";
import { PostgresStore } from "./postgres";
import type { Store } from "./types";

declare global { var __twiggyStore: Store | undefined; }

export function getStore(): Store {
  if (!globalThis.__twiggyStore) {
    const url = process.env.DATABASE_URL;
    globalThis.__twiggyStore = url ? new PostgresStore(url) : new MemoryStore();
  }
  return globalThis.__twiggyStore;
}

export function storeMode(): "postgres" | "memory" {
  return process.env.DATABASE_URL ? "postgres" : "memory";
}

/** Tests only: swap in a fresh in-memory store. */
export function resetStoreForTests(): MemoryStore {
  const s = new MemoryStore();
  globalThis.__twiggyStore = s;
  return s;
}
