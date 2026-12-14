import { GraphQLError } from "graphql";
import { createYoga, maskError } from "graphql-yoga";
import { config } from "./config.js";
import type { Context } from "./context.js";
import { prisma } from "./db.js";
import { AppError, mapPothosValidationError } from "./errors.js";
import { schema } from "./schema/index.js";
import { createServices } from "./services/index.js";

const isProduction = config.nodeEnv === "production";

const services = createServices(prisma);

export const yoga = createYoga<Record<string, unknown>, Context>({
  schema,
  context: () => ({ prisma, services }),
  graphqlEndpoint: "/graphql",
  graphiql: !isProduction,
  landingPage: false,
  maskedErrors: {
    maskError(error, message, isDev) {
      const mapped = error instanceof GraphQLError ? mapPothosValidationError(error) : error;
      if (mapped instanceof AppError) return mapped;
      if (mapped instanceof GraphQLError && mapped.cause instanceof AppError) return mapped;

      const masked = maskError(mapped, message, isDev);
      if (masked !== mapped) console.error("Unexpected error", mapped);
      return masked;
    },
  },
});
