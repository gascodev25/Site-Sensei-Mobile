import { Pool, neonConfig } from '@neondatabase/serverless';
import type { NeonHttpDatabase } from 'drizzle-orm/neon-http';
import { drizzle as drizzleWs } from 'drizzle-orm/neon-serverless';
import ws from 'ws';
import * as schema from "@shared/schema";

// Always prefer NEON_DATABASE_URL (the ITEX production database — source of truth).
// Fall back to DATABASE_URL (Replit Helium) only if NEON_DATABASE_URL is absent.
const dbUrl = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL;

if (!dbUrl) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

// The Node server keeps a reusable database pool. The HTTP driver creates a
// fresh network request for each query, which is particularly costly between
// ITEX and Neon and can turn one screen load into several seconds of latency.
function createDb() {
  neonConfig.webSocketConstructor = ws;
  const pool = new Pool({
    connectionString: dbUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  return drizzleWs(pool, { schema });
}

export function createInventoryPool() {
  return new Pool({ connectionString: dbUrl, max: 3 });
}

// Keep the HTTP-compatible query type used across the existing storage layer.
// Both Drizzle Postgres drivers expose the same query-building API; this cast
// only prevents WebSocket result internals from leaking into application types.
export const db = createDb() as unknown as NeonHttpDatabase<typeof schema>;
