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
