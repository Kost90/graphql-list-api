/**
 * mapPrismaError is a pure function: Prisma error in, AppError (or the same error) out.
 * No database and no mocks needed, so it is the cheapest place to pin down which Prisma
 * codes become which client-facing codes.
 */
import { DriverAdapterError } from "@prisma/driver-adapter-utils";
import { describe, expect, it } from "vitest";
import {
  AppError,
  BadUserInputError,
  ConflictError,
  isRetryableTransactionError,
  mapPrismaError,
  NotFoundError,
  RetryTransactionError,
  toInputIssues,
} from "../../src/errors.js";
import { addTaskInputSchema } from "../../src/schema/validations.js";
import { prismaError, TASK_ID } from "../helpers/fixtures.js";

describe("toInputIssues", () => {
  it("keeps only path, code and message of Zod issues", () => {
    const zodIssues = addTaskInputSchema.safeParse({ taskListId: "x", title: "" }).error?.issues;

    expect(toInputIssues(zodIssues ?? [])).toEqual([
      { path: ["taskListId"], code: "invalid_format", message: "Invalid UUID" },
      { path: ["title"], code: "too_small", message: expect.any(String) },
    ]);
  });

  it("turns { key } path segments and symbols into plain keys", () => {
    const sym = Symbol("field");

    const [issue] = toInputIssues([{ message: "bad", path: ["input", { key: 0 }, sym] }]);

    expect(issue?.path).toEqual(["input", 0, "Symbol(field)"]);
  });

  it('uses an empty path and "invalid" when the issue has no path or code', () => {
    expect(toInputIssues([{ message: "bad" }])).toEqual([
      { path: [], code: "invalid", message: "bad" },
    ]);
  });
});

describe("BadUserInputError.fromIssues", () => {
  const issues = [{ path: ["input", "title"], code: "too_small", message: "Too short" }];

  it("puts the issues into extensions with the BAD_USER_INPUT code", () => {
    const error = BadUserInputError.fromIssues(issues);

    expect(error).toBeInstanceOf(BadUserInputError);
    expect(error).toMatchObject({
      message: "Invalid input",
      code: "BAD_USER_INPUT",
      extensions: { code: "BAD_USER_INPUT", statusCode: 400, issues },
    });
  });

  it("keeps a custom message and extra details next to the issues", () => {
    const error = BadUserInputError.fromIssues(issues, "Title is invalid", {
      details: { hint: "x" },
    });

    expect(error).toMatchObject({
      message: "Title is invalid",
      extensions: { hint: "x", issues },
    });
  });
});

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

  it.each([
    [
      "the pg adapter's TransactionWriteConflict",
      new DriverAdapterError({ kind: "TransactionWriteConflict" }),
    ],
    ["a RetryTransactionError (retries ran out)", new RetryTransactionError("moved")],
  ])("maps %s to CONFLICT", (_label, original) => {
    const result = mapPrismaError(original, { entity: "Task", id: TASK_ID });

    expect(result).toBeInstanceOf(ConflictError);
    expect(result).toMatchObject({ code: "CONFLICT", cause: original });
  });
});

describe("isRetryableTransactionError", () => {
  it.each([
    ["P2034", prismaError("P2034")],
    [
      "TransactionWriteConflict (40001 or the deadlock 40P01)",
      new DriverAdapterError({ kind: "TransactionWriteConflict" }),
    ],
    ["RetryTransactionError", new RetryTransactionError("moved")],
  ])("accepts %s", (_label, error) => {
    expect(isRetryableTransactionError(error)).toBe(true);
  });

  it.each([
    ["NOT_FOUND", new NotFoundError("Task", TASK_ID)],
    ["P2002 (unique violation)", prismaError("P2002")],
    ["P2025 (record not found)", prismaError("P2025")],
    ["a plain Error", new Error("boom")],
  ])("rejects %s", (_label, error) => {
    expect(isRetryableTransactionError(error)).toBe(false);
  });
});
