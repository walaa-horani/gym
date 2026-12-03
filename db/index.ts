import "server-only";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";

// Reused across hot reloads in development so connections do not pile up.
const globalStore = globalThis as unknown as { gymPool?: Pool };
export const pool = (globalStore.gymPool ??= new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  // Never wait forever for one of the ten connections.
  connectionTimeoutMillis: 5_000,
}));

export const db = drizzle(pool);
