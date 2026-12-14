import * as z from "zod";
import { yoga } from "../../src/yoga.js";

const graphQLResponseSchema = z.object({
  data: z.record(z.string(), z.unknown()).nullish(),
  errors: z
    .array(
      z.object({
        message: z.string(),
        path: z.array(z.union([z.string(), z.number()])).optional(),
        extensions: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .optional(),
});

export type GraphQLResponse = z.infer<typeof graphQLResponseSchema>;

type Operation = {
  query: string;
  variables?: Record<string, unknown>;
};

/**
 * "ok" for a response without errors, otherwise the `extensions.code` of its first error.
 * Handy when the result of a request is not known in advance (e.g. concurrent requests).
 */
export function outcome(result: GraphQLResponse): string {
  const error = result.errors?.[0];
  if (error === undefined) return "ok";
  const code = error.extensions?.code;
  return typeof code === "string" ? code : `no code: ${error.message}`;
}

/**
 * Run a GraphQL operation through the real Yoga instance (schema, validation, error masking)
 * without starting an HTTP server.
 */
export async function executeOperation({ query, variables }: Operation): Promise<GraphQLResponse> {
  const response = await yoga.fetch("http://localhost/graphql", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  return graphQLResponseSchema.parse(await response.json());
}
