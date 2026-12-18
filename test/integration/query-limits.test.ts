/**
 * The schema has a cycle (TaskList.tasks → Task.taskList → TaskList.tasks …) and the client
 * chooses the shape of the query, so the cost of a request is set by the caller. These tests pin
 * down that the complexity plugin rejects expensive queries before any resolver runs, while a
 * normal client query still passes.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma, seedTaskList } from "../helpers/db.js";
import { executeOperation, outcome } from "../helpers/graphql.js";

/** A list page with a page of tasks in each list: what a real client asks for. */
const NORMAL_QUERY = `
  {
    taskLists(first: 20) {
      edges { node { id title tasks(first: 20) { edges { node { id title completed position } } } } }
    }
  }
`;

/** Few fields, but 50 × 50 rows: its cost must follow `first`, not a fixed list multiplier. */
const LARGE_PAGES_QUERY = `
  {
    taskLists(first: 50) {
      edges { node { id tasks(first: 50) { edges { node { id } } } } }
    }
  }
`;

/** Follows the cycle TaskList → tasks → taskList → tasks: each level multiplies the result. */
const CYCLE_QUERY = `
  {
    taskLists(first: 50) {
      edges { node { tasks(first: 50) {
        edges { node { taskList { tasks(first: 50) {
          edges { node { taskList { tasks(first: 50) {
            edges { node { id } }
          } } } }
        } } } }
      } } }
    }
  }
`;

/** Many aliases of a cheap field: each one is a separate database query. */
const ALIASES_QUERY = `{ ${Array.from(
  { length: 60 },
  (_, i) => `a${i}: taskLists(first: 1) { pageInfo { hasNextPage } }`,
).join(" ")} }`;

describe("query limits (integration)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("accepts a normal query: 20 lists with 20 tasks each", async () => {
    await seedTaskList(["A", "B"]);

    const result = await executeOperation({ query: NORMAL_QUERY });

    expect(result.errors).toBeUndefined();
  });

  it.each([
    ["50 lists × 50 tasks", LARGE_PAGES_QUERY],
    ["a query that follows the TaskList ↔ Task cycle", CYCLE_QUERY],
    ["60 aliases of taskLists", ALIASES_QUERY],
  ])("rejects %s with BAD_USER_INPUT without querying the database", async (_label, query) => {
    const listFindMany = vi.spyOn(prisma.taskList, "findMany");
    const taskFindMany = vi.spyOn(prisma.task, "findMany");

    const result = await executeOperation({ query });

    expect(outcome(result)).toBe("BAD_USER_INPUT");
    expect(result.errors?.[0]?.message).toMatch(/exceeds maximum (complexity|depth|breadth)/);
    expect(listFindMany).not.toHaveBeenCalled();
    expect(taskFindMany).not.toHaveBeenCalled();
  });
});
