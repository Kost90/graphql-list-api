import SchemaBuilder from "@pothos/core";
import ComplexityPlugin from "@pothos/plugin-complexity";
import PrismaPlugin from "@pothos/plugin-prisma";
import RelayPlugin from "@pothos/plugin-relay";
import ValidationPlugin from "@pothos/plugin-validation";
import { DateTimeISOResolver } from "graphql-scalars";
import { config } from "../config.js";
import type { Context } from "../context.js";
import { BadUserInputError, toInputIssues } from "../errors.js";
import type PrismaTypes from "../generated/pothos-prisma-types.js";
import { getDatamodel } from "../generated/pothos-prisma-types.js";

/** Page size of every connection when `first`/`last` is not given. */
export const DEFAULT_PAGE_SIZE = 20;
/** Largest page of every connection: a larger `first`/`last` is clamped to it. */
export const MAX_PAGE_SIZE = 50;

/**
 * Complexity of a connection field: its selection is counted once per row it can return, that is
 * `first` (or `last`) clamped to MAX_PAGE_SIZE. So `taskLists(first: 50) { … tasks(first: 50) }`
 * costs about 50 × 50 rows, and asking for fewer rows makes a query cheaper.
 * The `edges` list itself has multiplier 1 (`relay.edgesFieldOptions` below), so rows are not
 * counted twice.
 */
export function connectionComplexity(args: { first?: number | null; last?: number | null }): {
  field: number;
  multiplier: number;
} {
  const rows = args.first ?? args.last ?? DEFAULT_PAGE_SIZE;
  return { field: 1, multiplier: Math.min(rows, MAX_PAGE_SIZE) };
}

export const builder = new SchemaBuilder<{
  PrismaTypes: PrismaTypes;
  Context: Context;
  Scalars: { DateTime: { Input: Date; Output: Date } };
}>({
  plugins: [PrismaPlugin, RelayPlugin, ValidationPlugin, ComplexityPlugin],
  prisma: {
    client: (ctx) => ctx.prisma,
    dmmf: getDatamodel(),
    onUnusedQuery: config.nodeEnv === "production" ? null : "warn",
    maxConnectionSize: MAX_PAGE_SIZE,
    defaultConnectionSize: DEFAULT_PAGE_SIZE,
  },
  relay: {
    nodeQueryOptions: false,
    nodesQueryOptions: false,
    // The rows of a page are counted by the connection field (connectionComplexity).
    edgesFieldOptions: { complexity: { field: 1, multiplier: 1 } },
  },
  validation: {
    validationError: (failure) => BadUserInputError.fromIssues(toInputIssues(failure.issues)),
  },
  complexity: {
    defaultComplexity: 1,
    defaultListMultiplier: 10,
    limit: {
      // Each field costs 1, multiplied by the rows of the connections above it (pageInfo
      // included). With the default page sizes, 20 lists × 20 tasks cost 2 501 with 4 task
      // fields and 5 021 with every field and pageInfo; 50 × 50 with only `id` costs 7 701.
      complexity: 6000,
      // A connection adds 2 levels (edges, node). The deepest query without the TaskList ↔ Task
      // cycle, taskLists → edges → node → tasks → edges → node → field, has depth 7, and 8
      // still allows `taskList { title }` of a task. One more round through the cycle
      // (… → taskList → tasks → edges → node → field) needs 11.
      depth: 8,
      // Total number of selected fields, aliases included.
      breadth: 50,
    },
  },
});

builder.addScalarType("DateTime", DateTimeISOResolver);
builder.queryType({});
builder.mutationType({});
