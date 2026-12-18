import { PothosValidationError } from "@pothos/core";
import { isDriverAdapterError } from "@prisma/driver-adapter-utils";
import { GraphQLError, locatedError } from "graphql";
import { Prisma } from "./generated/prisma/client.js";

export const ErrorCode = {
  NOT_FOUND: "NOT_FOUND",
  BAD_USER_INPUT: "BAD_USER_INPUT",
  CONFLICT: "CONFLICT",
  INTERNAL_SERVER_ERROR: "INTERNAL_SERVER_ERROR",
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  NOT_FOUND: 404,
  BAD_USER_INPUT: 400,
  CONFLICT: 409,
  INTERNAL_SERVER_ERROR: 500,
};

type AppErrorOptions = {
  details?: Record<string, unknown>;
  cause?: unknown;
};

export class AppError extends GraphQLError {
  readonly code: ErrorCode;
  readonly statusCode: number;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    const statusCode = STATUS_BY_CODE[code];
    super(message, {
      cause: options.cause,
      extensions: { ...options.details, code, statusCode },
    });
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class NotFoundError extends AppError {
  constructor(entity: Prisma.ModelName, id: string, options: { cause?: unknown } = {}) {
    super(ErrorCode.NOT_FOUND, `${entity} with id "${id}" was not found`, {
      details: { entity, id },
      cause: options.cause,
    });
  }
}

/**
 * One problem with the client's input, as sent in `extensions.issues` of a BAD_USER_INPUT error.
 * `path` starts at the GraphQL argument, e.g. ["input", "title"].
 */
export type InputIssue = {
  path: (string | number)[];
  code: string;
  message: string;
};

/** The shape of a Standard Schema issue (what Zod and the Pothos validation plugin report). */
type SchemaIssue = {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
};

export class BadUserInputError extends AppError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super(ErrorCode.BAD_USER_INPUT, message, options);
  }

  /** BAD_USER_INPUT with `extensions.issues`: the one format for every input error. */
  static fromIssues(
    issues: InputIssue[],
    message = "Invalid input",
    options: AppErrorOptions = {},
  ): BadUserInputError {
    return new BadUserInputError(message, {
      ...options,
      details: { ...options.details, issues },
    });
  }
}

function toPathSegment(segment: PropertyKey | { readonly key: PropertyKey }): string | number {
  const key = typeof segment === "object" ? segment.key : segment;
  return typeof key === "symbol" ? String(key) : key;
}

/**
 * Keep only path, code and message of schema issues. Zod adds internals (origin, format,
 * pattern with the full regex, minimum, ...) that must not reach the client.
 */
export function toInputIssues(issues: readonly SchemaIssue[]): InputIssue[] {
  return issues.map((issue) => ({
    path: issue.path?.map(toPathSegment) ?? [],
    code: "code" in issue && typeof issue.code === "string" ? issue.code : "invalid",
    message: issue.message,
  }));
}

export class ConflictError extends AppError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super(ErrorCode.CONFLICT, message, options);
  }
}

/**
 * Thrown inside a transaction when the data it read before taking a lock has changed (a task
 * was moved to another list meanwhile). It is not sent to clients: `withRetry` runs the
 * transaction again, and if attempts run out `mapPrismaError` turns it into CONFLICT.
 */
export class RetryTransactionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/**
 * Whether a failed transaction can safely be run again from the start: a serialization failure
 * or a deadlock (P2034, or the pg adapter's TransactionWriteConflict, which covers both 40001
 * and 40P01), or a RetryTransactionError.
 */
export function isRetryableTransactionError(err: unknown): boolean {
  if (err instanceof RetryTransactionError) return true;
  if (isDriverAdapterError(err) && err.cause.kind === "TransactionWriteConflict") return true;
  return isPrismaError(err, "P2034");
}

export function isPrismaError(
  err: unknown,
  code: string,
): err is Prisma.PrismaClientKnownRequestError {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === code;
}

/**
 * Turn a known Prisma error into an AppError. Anything unknown is returned
 * unchanged, so Yoga masks it as "Unexpected error.".
 */
export function mapPrismaError(
  err: unknown,
  ctx: { entity: Prisma.ModelName; id?: string },
): unknown {
  if (err instanceof AppError) return err;
  if (
    err instanceof RetryTransactionError ||
    (isDriverAdapterError(err) && err.cause.kind === "TransactionWriteConflict")
  ) {
    return new ConflictError(`${ctx.entity} was modified concurrently, please retry`, {
      cause: err,
    });
  }
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return err;

  switch (err.code) {
    case "P2025":
      return new NotFoundError(ctx.entity, ctx.id ?? "unknown", {
        cause: err,
      });
    case "P2002":
      return new ConflictError(`${ctx.entity} violates a unique constraint`, {
        cause: err,
      });
    case "P2003":
      return new BadUserInputError(`${ctx.entity} references a record that does not exist`, {
        cause: err,
      });
    case "P2034":
      return new ConflictError(`${ctx.entity} was modified concurrently, please retry`, {
        cause: err,
      });
    default:
      return err;
  }
}

/**
 * Pothos checks connection arguments itself (negative `first`/`last`, `before` with `after`,
 * a malformed cursor) and throws PothosValidationError, which has no `code`. Re-wrap it as
 * BAD_USER_INPUT, keeping the error's location and path. Other errors are returned unchanged.
 */
export function mapPothosValidationError(error: GraphQLError): GraphQLError {
  if (!(error.cause instanceof PothosValidationError)) return error;
  return locatedError(
    new BadUserInputError(error.cause.message, { cause: error.cause }),
    error.nodes,
    error.path,
  );
}
