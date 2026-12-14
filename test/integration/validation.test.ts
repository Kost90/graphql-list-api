import { describe, expect, it } from "vitest";
import * as z from "zod";
import { createTaskList, prisma, seedTaskList } from "../helpers/db.js";
import { executeOperation } from "../helpers/graphql.js";

/* GraphQL Query*/
const TASKS_PAGE = `
    query Tasks($taskListId: ID!, $first: Int) {
      tasks(taskListId: $taskListId, first: $first) {
        edges {
          node {
            id
          }
        }
        pageInfo {
          hasNextPage
        }
      }
    }
  `;

const VALID_ID = "11111111-1111-4111-8111-111111111111";

type InvalidCase = {
  name: string;
  field: string;
  query: string;
  variables: Record<string, unknown>;
  path: (string | number)[];
  code: string;
};

const invalidCases: InvalidCase[] = [
  {
    name: "addTaskList with a whitespace-only title",
    field: "addTaskList",
    query: `mutation($input: AddTaskListInput!) { addTaskList(input: $input) { id } }`,
    variables: { input: { title: "   " } },
    path: ["input", "title"],
    code: "too_small",
  },
  {
    name: "addTask with a non-UUID taskListId",
    field: "addTask",
    query: `mutation($input: AddTaskInput!) { addTask(input: $input) { id } }`,
    variables: { input: { taskListId: "not-a-uuid", title: "Task" } },
    path: ["input", "taskListId"],
    code: "invalid_format",
  },
  {
    name: "updateTask with neither title nor completed",
    field: "updateTask",
    query: `mutation($input: UpdateTaskInput!) { updateTask(input: $input) { id } }`,
    variables: { input: { id: VALID_ID } },
    path: ["input"],
    code: "custom",
  },
  {
    name: "moveTask with a negative position",
    field: "moveTask",
    query: `mutation($input: MoveTaskInput!) { moveTask(input: $input) { id } }`,
    variables: { input: { id: VALID_ID, position: -1 } },
    path: ["input", "position"],
    code: "too_small",
  },
  {
    name: "deleteTask with a non-UUID id",
    field: "deleteTask",
    query: `mutation($input: DeleteTaskInput!) { deleteTask(input: $input) }`,
    variables: { input: { id: "not-a-uuid" } },
    path: ["input", "id"],
    code: "invalid_format",
  },
  {
    name: "deleteTaskList with a non-UUID id",
    field: "deleteTaskList",
    query: `mutation($input: DeleteTaskListInput!) { deleteTaskList(input: $input) }`,
    variables: { input: { id: "not-a-uuid" } },
    path: ["input", "id"],
    code: "invalid_format",
  },
  {
    name: "task with a non-UUID id",
    field: "task",
    query: `query($id: ID!) { task(id: $id) { id } }`,
    variables: { id: "not-a-uuid" },
    path: ["id"],
    code: "invalid_format",
  },
  {
    name: "tasks with a non-UUID taskListId",
    field: "tasks",
    query: `query($id: ID!) { tasks(taskListId: $id) { edges { node { id } } } }`,
    variables: { id: "not-a-uuid" },
    path: ["taskListId"],
    code: "invalid_format",
  },
];

describe("input validation through the API (integration)", () => {
  it.each(invalidCases)(
    "rejects $name with BAD_USER_INPUT",
    async ({ field, query, variables, path, code }) => {
      const result = await executeOperation({ query, variables });

      expect(result.data).toEqual({ [field]: null });
      expect(result.errors).toHaveLength(1);
      expect(result.errors?.[0]?.extensions).toMatchObject({ code: "BAD_USER_INPUT" });
      expect(result.errors?.[0]?.extensions?.issues).toEqual([
        { path, code, message: expect.any(String) },
      ]);
    },
  );

  it("reports every invalid field of one input at once", async () => {
    const result = await executeOperation({
      query: `mutation($input: AddTaskInput!) { addTask(input: $input) { id } }`,
      variables: { input: { taskListId: "not-a-uuid", title: "" } },
    });

    expect(result.errors?.[0]?.extensions?.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ["input", "taskListId"] }),
        expect.objectContaining({ path: ["input", "title"] }),
      ]),
    );
  });

  it("does not write anything when the input is invalid", async () => {
    const list = await createTaskList();

    const result = await executeOperation({
      query: `mutation($input: AddTaskInput!) { addTask(input: $input) { id } }`,
      variables: { input: { taskListId: list.id, title: "x".repeat(201) } },
    });

    expect(result.errors?.[0]?.extensions).toMatchObject({
      code: "BAD_USER_INPUT",
      issues: [expect.objectContaining({ path: ["input", "title"], code: "too_big" })],
    });
    expect(await prisma.task.count()).toBe(0);
  });
});

describe("pagination arguments of tasks (integration)", () => {
  const pageSchema = z.object({
    tasks: z.object({
      edges: z.array(z.unknown()),
      pageInfo: z.object({ hasNextPage: z.boolean() }),
    }),
  });

  it("rejects a negative page size with BAD_USER_INPUT", async () => {
    const list = await createTaskList();

    const result = await executeOperation({
      query: TASKS_PAGE,
      variables: { taskListId: list.id, first: -1 },
    });

    expect(result.errors?.[0]?.extensions?.code).toBe("BAD_USER_INPUT");
  });

  it("caps the page size at 50", async () => {
    const { list } = await seedTaskList(Array.from({ length: 60 }, (_, i) => `Task ${i}`));

    const result = await executeOperation({
      query: TASKS_PAGE,
      variables: { taskListId: list.id, first: 1000 },
    });

    expect(result.errors).toBeUndefined();
    const page = pageSchema.parse(result.data);
    expect(page.tasks.edges).toHaveLength(50);
    expect(page.tasks.pageInfo.hasNextPage).toBe(true);
  });
});
