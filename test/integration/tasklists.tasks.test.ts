import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { createTaskList, prisma, seedTaskList } from "../helpers/db.js";
import { executeOperation } from "../helpers/graphql.js";

/* GraphQL Queries */
const TASK_LISTS_WITH_TASKS = `
  query TaskListsWithTasks($first: Int, $completed: Boolean) {
    taskLists {
      edges {
        node {
          title
          tasks(first: $first, completed: $completed) {
            edges {
              node {
                title
                position
              }
            }
            pageInfo {
              hasNextPage
            }
          }
        }
      }
    }
  }
`;

const MOVE_TASK = `
  mutation MoveTask($input: MoveTaskInput!) {
    moveTask(input: $input) {
      id
    }
  }
`;

const responseSchema = z.object({
  taskLists: z.object({
    edges: z.array(
      z.object({
        node: z.object({
          title: z.string(),
          tasks: z.object({
            edges: z.array(
              z.object({ node: z.object({ title: z.string(), position: z.number() }) }),
            ),
            pageInfo: z.object({ hasNextPage: z.boolean() }),
          }),
        }),
      }),
    ),
  }),
});

type ListView = { title: string; tasks: string[]; hasNextPage: boolean };

async function readTaskLists(variables: { first?: number; completed?: boolean } = {}) {
  const result = await executeOperation({ query: TASK_LISTS_WITH_TASKS, variables });
  expect(result.errors).toBeUndefined();
  return responseSchema.parse(result.data).taskLists.edges.map(
    ({ node: list }): ListView => ({
      title: list.title,
      tasks: list.tasks.edges.map((edge) => edge.node.title),
      hasNextPage: list.tasks.pageInfo.hasNextPage,
    }),
  );
}

describe("TaskList.tasks (integration)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns each list's own tasks in position order, limited by first", async () => {
    const work = await createTaskList("Work");

    await prisma.task.createMany({
      data: [
        { title: "W3", position: 2, taskListId: work.id },
        { title: "W1", position: 0, taskListId: work.id },
        { title: "W2", position: 1, taskListId: work.id },
      ],
    });
    await seedTaskList(["H1"], "Home");
    await createTaskList("Empty");

    const lists = await readTaskLists({ first: 2 });

    expect(lists).toEqual([
      { title: "Work", tasks: ["W1", "W2"], hasNextPage: true },
      { title: "Home", tasks: ["H1"], hasNextPage: false },
      { title: "Empty", tasks: [], hasNextPage: false },
    ]);
  });

  it("filters the tasks of each list by completion status", async () => {
    const { list: work } = await seedTaskList(["W1", "W2", "W3"], "Work");
    await seedTaskList(["H1"], "Home");
    await prisma.task.updateMany({
      where: { taskListId: work.id, title: { in: ["W1", "W3"] } },
      data: { completed: true },
    });

    const lists = await readTaskLists({ completed: true });

    expect(lists).toEqual([
      { title: "Work", tasks: ["W1", "W3"], hasNextPage: false },
      { title: "Home", tasks: [], hasNextPage: false },
    ]);
  });

  it("reflects the new order after moveTask", async () => {
    const { tasks } = await seedTaskList(["A", "B", "C"], "Work");

    const moved = await executeOperation({
      query: MOVE_TASK,
      variables: { input: { id: tasks[0]?.id, position: 2 } },
    });
    expect(moved.errors).toBeUndefined();

    const lists = await readTaskLists();
    expect(lists).toEqual([{ title: "Work", tasks: ["B", "C", "A"], hasNextPage: false }]);
  });

  it("loads the tasks of all lists with the parent query, not one query per list", async () => {
    await seedTaskList(["W1", "W2"], "Work");
    await seedTaskList(["H1"], "Home");
    await seedTaskList(["S1"], "Shopping");

    const listFindMany = vi.spyOn(prisma.taskList, "findMany");
    const listFallback = vi.spyOn(prisma.taskList, "findUniqueOrThrow");
    const taskFindMany = vi.spyOn(prisma.task, "findMany");

    const lists = await readTaskLists();

    expect(lists).toHaveLength(3);
    expect(listFindMany).toHaveBeenCalledTimes(1);
    expect(listFallback).not.toHaveBeenCalled();
    expect(taskFindMany).not.toHaveBeenCalled();
  });
});
