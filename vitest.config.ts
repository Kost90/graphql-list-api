import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

// Vitest does not put .env values into process.env, so read it here to pick up TEST_DATABASE_URL.
if (existsSync(".env")) process.loadEnvFile(".env");

const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ??
  "postgresql://postgres:postgres@localhost:5432/tasks_list_test?schema=public";

// Vite's default resolve conditions add "development", and graphql@17 ships a separate build
// under that condition. Our src/ files would then get graphql/__dev__ while graphql-yoga and
// Pothos (loaded by Node) get the normal build: two GraphQLError classes, so `instanceof` in
// src/yoga.ts maskError fails and every AppError is masked as INTERNAL_SERVER_ERROR.
// Resolve without "development", like Node does at runtime.
const conditions = ["module", "node"];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    passWithNoTests: true,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["test/unit/**/*.test.ts"],
          environment: "node",
          env: { NODE_ENV: "test" },
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["test/integration/**/*.test.ts"],
          environment: "node",
          // src/config.ts and src/db.ts read these, so the app's own Prisma client and Yoga
          // instance connect to the test database.
          env: { NODE_ENV: "test", DATABASE_URL: testDatabaseUrl },
          globalSetup: ["test/global-setup.ts"],
          setupFiles: ["test/setup/integration.ts"],
          // All files share one database and truncate it before each test.
          fileParallelism: false,
          testTimeout: 15_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
});
