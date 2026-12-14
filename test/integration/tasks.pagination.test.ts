import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as z from "zod";
import { createTaskList, seedTaskList } from "../helpers/db.js";
import { executeOperation } from "../helpers/graphql.js";

/* GraphQL Queries */
const TASKS_PAGE = `
  query Tasks($taskListId: ID!, $first: Int, $after: String) {
    tasks(taskListId: $taskListId, first: $first, after: $after) {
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

const DELETE_TASK = `
  mutation DeleteTask($input: DeleteTaskInput!) {
    deleteTask(input: $input)
  }
`;

const pageSchema = z.object({
  tasks: z.object({
    edges: z.array(z.object({ node: z.object({ title: z.string() }) })),
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  }),
});

type Page = { titles: string[]; hasNextPage: boolean; endCursor: string | null };

async function readPage(taskListId: string, first: number, after?: string | null): Promise<Page> {
  const result = await executeOperation({
    query: TASKS_PAGE,
    variables: { taskListId, first, after },
  });
  expect(result.errors).toBeUndefined();
  const { tasks } = pageSchema.parse(result.data);
  return {
    titles: tasks.edges.map((edge) => edge.node.title),
    hasNextPage: tasks.pageInfo.hasNextPage,
    endCursor: tasks.pageInfo.endCursor,
  };
}

async function deleteTask(id: string | undefined): Promise<void> {
  const result = await executeOperation({ query: DELETE_TASK, variables: { input: { id } } });
  expect(result.errors).toBeUndefined();
}

describe("tasks pagination (integration)", () => {
  it("returns every task once, in list order, when following endCursor", async () => {
    const { list } = await seedTaskList(["A", "B", "C", "D", "E"]);

    const seen: string[] = [];
    let after: string | null = null;
    for (;;) {
      const page = await readPage(list.id, 2, after);
      seen.push(...page.titles);
      if (!page.hasNextPage) break;
      after = page.endCursor;
    }

    expect(seen).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("continues right after the cursor task when a task before it is deleted", async () => {
    const { list, tasks } = await seedTaskList(["A", "B", "C", "D", "E"]);

    const first = await readPage(list.id, 2);
    expect(first.titles).toEqual(["A", "B"]);

    await deleteTask(tasks[0]?.id);

    const second = await readPage(list.id, 2, first.endCursor);
    expect(second.titles).toEqual(["C", "D"]);
  });

  it("returns an empty last page when the cursor task itself was deleted", async () => {
    const { list, tasks } = await seedTaskList(["A", "B", "C", "D"]);

    const first = await readPage(list.id, 2);
    expect(first.titles).toEqual(["A", "B"]);

    await deleteTask(tasks[1]?.id);

    const second = await readPage(list.id, 2, first.endCursor);
    expect(second).toMatchObject({ titles: [], hasNextPage: false });
  });

  it("fails with NOT_FOUND for an unknown list", async () => {
    const unknownId = randomUUID();

    const result = await executeOperation({
      query: TASKS_PAGE,
      variables: { taskListId: unknownId, first: 2 },
    });

    expect(result.data).toEqual({ tasks: null });
    expect(result.errors?.[0]?.extensions).toMatchObject({
      code: "NOT_FOUND",
      entity: "TaskList",
      id: unknownId,
    });
  });

  it("returns an empty page without errors for an existing empty list", async () => {
    const list = await createTaskList();

    const page = await readPage(list.id, 2);

    expect(page).toMatchObject({ titles: [], hasNextPage: false });
  });
});
