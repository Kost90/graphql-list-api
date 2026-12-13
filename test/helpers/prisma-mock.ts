import { type DeepMockProxy, mockDeep } from "vitest-mock-extended";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

export type PrismaMock = DeepMockProxy<PrismaClient>;

/**
 * A deep mock of PrismaClient for unit tests. Interactive transactions run their callback
 * with the same mock as `tx`, so stubs like `prisma.task.findUnique` also apply inside
 * `$transaction`.
 *
 * Unit tests must not import src/db.ts or src/yoga.ts: they need DATABASE_URL.
 */
export function createPrismaMock(): PrismaMock {
  const prisma = mockDeep<PrismaClient>();
  prisma.$transaction.mockImplementation((fn) => fn(prisma));
  return prisma;
}
