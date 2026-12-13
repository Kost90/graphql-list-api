import { GraphQLError } from "graphql";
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

export class BadUserInputError extends AppError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super(ErrorCode.BAD_USER_INPUT, message, options);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super(ErrorCode.CONFLICT, message, options);
  }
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
