/**
 * mapPrismaError is a pure function: Prisma error in, AppError (or the same error) out.
 * No database and no mocks needed, so it is the cheapest place to pin down which Prisma
 * codes become which client-facing codes.
 */
import { describe, expect, it } from "vitest";
import {
  AppError,
  BadUserInputError,
  ConflictError,
  mapPrismaError,
  NotFoundError,
} from "../../src/errors.js";
import { prismaError, TASK_ID } from "../helpers/fixtures.js";

describe("mapPrismaError", () => {
  it("maps P2025 (record not found) to NOT_FOUND with entity and id", () => {
    const original = prismaError("P2025");

    const result = mapPrismaError(original, { entity: "Task", id: TASK_ID });

    expect(result).toBeInstanceOf(NotFoundError);
    expect(result).toMatchObject({
      code: "NOT_FOUND",
      extensions: { code: "NOT_FOUND", entity: "Task", id: TASK_ID },
      cause: original,
    });
  });

  it('uses "unknown" as the id when none is given', () => {
    const result = mapPrismaError(prismaError("P2025"), { entity: "Task" });

    expect(result).toBeInstanceOf(NotFoundError);
    expect(result).toMatchObject({ message: 'Task with id "unknown" was not found' });
  });

  it.each([
    ["P2002", "unique constraint violation", "Task violates a unique constraint"],
    [
      "P2034",
      "serialization failure / write conflict",
      "Task was modified concurrently, please retry",
    ],
  ])("maps %s (%s) to CONFLICT", (code, _label, message) => {
    const original = prismaError(code);

    const result = mapPrismaError(original, { entity: "Task", id: TASK_ID });

    expect(result).toBeInstanceOf(ConflictError);
    expect(result).toMatchObject({
      code: "CONFLICT",
      message,
      extensions: { statusCode: 409 },
      cause: original,
    });
  });

  it("maps P2003 (foreign key violation) to BAD_USER_INPUT", () => {
    const original = prismaError("P2003");

    const result = mapPrismaError(original, { entity: "Task" });

    expect(result).toBeInstanceOf(BadUserInputError);
    expect(result).toMatchObject({ code: "BAD_USER_INPUT", cause: original });
  });

  it("returns an AppError unchanged, so errors thrown in a transaction keep their code", () => {
    const appError = new NotFoundError("TaskList", TASK_ID);

    const result = mapPrismaError(appError, { entity: "Task", id: "other-id" });

    expect(result).toBe(appError);
  });

  it("returns unknown Prisma codes and non-Prisma errors unchanged, so Yoga masks them", () => {
    const unknownPrisma = prismaError("P1001");
    const plain = new Error("boom");

    expect(mapPrismaError(unknownPrisma, { entity: "Task" })).toBe(unknownPrisma);
    expect(mapPrismaError(plain, { entity: "Task" })).toBe(plain);
    expect(mapPrismaError(plain, { entity: "Task" })).not.toBeInstanceOf(AppError);
  });
});
