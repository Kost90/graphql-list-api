import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import pg from "pg";
import type { TestProject } from "vitest/node";

const DB_NAME_PATTERN = /^[a-z0-9_]+_test$/;

/**
 * Runs once before the integration project: creates the test database if needed and applies
 * migrations to it. The tables are truncated before each test (see test/setup/integration.ts).
 */
export default async function setup(project: TestProject): Promise<void> {
  const databaseUrl = project.config.env.DATABASE_URL;
  if (typeof databaseUrl !== "string" || databaseUrl === "") {
    throw new Error("DATABASE_URL is not set for the integration project");
  }

  const url = new URL(databaseUrl);
  const dbName = url.pathname.slice(1);

  // Tests truncate every table: refuse to run against anything that is not a test database.
  if (!DB_NAME_PATTERN.test(dbName)) {
    throw new Error(
      `Refusing to run integration tests against "${dbName}": the database name must end with "_test"`,
    );
  }

  await ensureDatabase(url, dbName);

  // Run the Prisma CLI with the current Node instead of `npx`: on Windows npx is npx.cmd, which
  // execFileSync cannot start without a shell (spawnSync npx ENOENT).
  // The CLI entry point (the `prisma` bin), exported by the package as "./build/index.js".
  const prismaCli = createRequire(import.meta.url).resolve("prisma/build/index.js");
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: "inherit",
  });
}

async function ensureDatabase(url: URL, dbName: string): Promise<void> {
  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  adminUrl.search = "";

  const client = new pg.Client({ connectionString: adminUrl.toString() });
  try {
    await client.connect();
  } catch (error) {
    throw new Error(
      `Cannot connect to PostgreSQL at ${url.host}. Is it running? Try: npm run docker:up`,
      { cause: error },
    );
  }

  try {
    const existing = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (existing.rowCount === 0) {
      // Identifiers cannot be bound as parameters; dbName is checked by DB_NAME_PATTERN above.
      await client.query(`CREATE DATABASE "${dbName}"`);
    }
  } finally {
    await client.end();
  }
}
