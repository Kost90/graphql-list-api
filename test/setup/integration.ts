import { afterAll, beforeEach } from "vitest";
import { prisma, resetDatabase } from "../helpers/db.js";

// Every test starts with empty tables.
beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});
