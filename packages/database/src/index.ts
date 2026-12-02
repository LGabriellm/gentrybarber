import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

export * from "./generated/prisma/client.js";

/** Create once per process; callers own the connection lifecycle. */
export function createDatabase(databaseUrl: string): PrismaClient {
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  const maxPool = Number(process.env.DATABASE_POOL_MAX);
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: databaseUrl,
      max: Number.isInteger(maxPool) && maxPool >= 2 && maxPool <= 100 ? maxPool : 20,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 15_000,
      idle_in_transaction_session_timeout: 30_000,
    }),
  });
}
