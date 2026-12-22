import { Pool } from "pg";

type PlatformDatabaseGlobal = typeof globalThis & {
  __aiwPlatformPool?: Pool;
};

/**
 * A separate, server-only connection for explicitly authorized platform-owner
 * operations. Its database role must have BYPASSRLS plus narrowly scoped
 * table/column grants documented in ENVIRONMENT_SETUP.md.
 */
export function getPlatformDatabasePool(): Pool | null {
  const connectionString = process.env.AIW_PLATFORM_DATABASE_URL?.trim();
  if (!connectionString) return null;
  const globalForPool = globalThis as PlatformDatabaseGlobal;
  if (!globalForPool.__aiwPlatformPool) {
    globalForPool.__aiwPlatformPool = new Pool({
      connectionString,
      max: 2,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
      application_name: "ai-workforce-platform-admin",
    });
  }
  return globalForPool.__aiwPlatformPool;
}
