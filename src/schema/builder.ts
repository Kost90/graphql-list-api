import SchemaBuilder from "@pothos/core";
import PrismaPlugin from "@pothos/plugin-prisma";
import RelayPlugin from "@pothos/plugin-relay";
import ValidationPlugin from "@pothos/plugin-validation";
import { DateTimeISOResolver } from "graphql-scalars";
import { config } from "../config.js";
import type { Context } from "../context.js";
import { BadUserInputError } from "../errors.js";
import type PrismaTypes from "../generated/pothos-prisma-types.js";
import { getDatamodel } from "../generated/pothos-prisma-types.js";

export const builder = new SchemaBuilder<{
  PrismaTypes: PrismaTypes;
  Context: Context;
  Scalars: { DateTime: { Input: Date; Output: Date } };
}>({
  plugins: [PrismaPlugin, RelayPlugin, ValidationPlugin],
  prisma: {
    client: (ctx) => ctx.prisma,
    dmmf: getDatamodel(),
    onUnusedQuery: config.nodeEnv === "production" ? null : "warn",
    maxConnectionSize: 50,
    defaultConnectionSize: 20,
  },
  relay: { nodeQueryOptions: false, nodesQueryOptions: false },
  validation: {
    validationError: (failure) =>
      new BadUserInputError("Invalid input", {
        details: { issues: failure.issues },
      }),
  },
});

builder.addScalarType("DateTime", DateTimeISOResolver);
builder.queryType({});
builder.mutationType({});
