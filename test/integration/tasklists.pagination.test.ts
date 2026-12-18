import { describe, expect, it } from "vitest";
import * as z from "zod";
import { prisma } from "../helpers/db.js";
import { executeOperation } from "../helpers/graphql.js";

/* GraphQL Queries */
const TASK_LISTS_PAGE = `
  query TaskLists($first: Int, $after: String) {
    taskLists(first: $first, after: $after) {
      edges {
        node {
          title
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

const pageSchema = z.object({
  taskLists: z.object({
    edges: z.array(z.object({ node: z.object({ title: z.string() }) })),
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  }),
});

type Page = { titles: string[]; hasNextPage: boolean; endCursor: string | null };

async function readPage(first?: number, after?: string | null): Promise<Page> {
  const result = await executeOperation({ query: TASK_LISTS_PAGE, variables: { first, after } });
  expect(result.errors).toBeUndefined();
  const { taskLists } = pageSchema.parse(result.data);
  return {
    titles: taskLists.edges.map((edge) => edge.node.title),
    hasNextPage: taskLists.pageInfo.hasNextPage,
    endCursor: taskLists.pageInfo.endCursor,
  };
}

/**
 * Create `count` lists in one statement. They all get the same `createdAt` (now() is fixed for
 * the statement), so their order depends on the `id` tie-breaker of the query.
 */
async function createLists(count: number): Promise<void> {
  await prisma.taskList.createMany({
    data: Array.from({ length: count }, (_, i) => ({ title: `L${i}` })),
  });
}

/** Titles in the order the API promises: oldest first, ties broken by id. */
async function expectedOrder(): Promise<string[]> {
  const lists = await prisma.taskList.findMany({
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { title: true },
  });
  return lists.map((list) => list.title);
}

describe("taskLists pagination (integration)", () => {
  it("returns every list once, in a stable order, when following endCursor", async () => {
    await createLists(7);

    const titles: string[] = [];
    let page = await readPage(3);
    titles.push(...page.titles);
    while (page.hasNextPage) {
      page = await readPage(3, page.endCursor);
      titles.push(...page.titles);
    }

    // Lists that share createdAt are neither skipped nor repeated across pages.
    expect(titles).toEqual(await expectedOrder());
  });

  it("returns 20 lists when first is not given", async () => {
    await createLists(25);

    const page = await readPage();

    expect(page.titles).toHaveLength(20);
    expect(page.hasNextPage).toBe(true);
  });

  it("returns at most 50 lists however large first is", async () => {
    await createLists(55);

    const page = await readPage(1000);

    expect(page.titles).toHaveLength(50);
    expect(page.hasNextPage).toBe(true);
  });

  it("returns an empty page when there are no lists", async () => {
    const page = await readPage(10);

    expect(page).toEqual({ titles: [], hasNextPage: false, endCursor: null });
  });
});
