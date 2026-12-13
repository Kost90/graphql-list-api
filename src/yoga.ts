import { GraphQLError } from "graphql";
import { createYoga, maskError } from "graphql-yoga";
import { config } from "./config.js";
import type { Context } from "./context.js";
import { prisma } from "./db.js";
import { AppError } from "./errors.js";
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
      if (error instanceof AppError) return error;
      if (error instanceof GraphQLError && error.originalError instanceof AppError) return error;

      const masked = maskError(error, message, isDev);
      if (masked !== error) console.error("Unexpected error", error);
      return masked;
    },
  },
});
