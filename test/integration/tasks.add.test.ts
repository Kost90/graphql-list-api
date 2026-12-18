import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createTaskList,
  expectDensePositions,
  listTitles,
  prisma,
  seedTaskList,
} from "../helpers/db.js";
import { executeOperation, outcome } from "../helpers/graphql.js";

/* GraphQL Queries*/

const ADD_TASK = `
  mutation AddTask($input: AddTaskInput!) {
    addTask(input: $input) {
      title
      position
      completed
    }
  }
`;

const DELETE_TASK = `
  mutation DeleteTask($input: DeleteTaskInput!) {
    deleteTask(input: $input)
  }
`;

function addTask(taskListId: string, title: string) {
  return executeOperation({ query: ADD_TASK, variables: { input: { taskListId, title } } });
}

describe("addTask (integration)", () => {
  it("appends each new task to the end of the list", async () => {
    const list = await createTaskList();

    const first = await addTask(list.id, "First");
    const second = await addTask(list.id, "Second");
    const third = await addTask(list.id, "Third");

    expect(first.data).toEqual({ addTask: { title: "First", position: 0, completed: false } });
    expect(second.data).toEqual({ addTask: { title: "Second", position: 1, completed: false } });
    expect(third.data).toEqual({ addTask: { title: "Third", position: 2, completed: false } });
    expect(await listTitles(list.id)).toEqual(["First", "Second", "Third"]);
    await expectDensePositions(list.id);
  });

  it("appends to the end after a task was deleted from the middle", async () => {
    const { list, tasks } = await seedTaskList(["A", "B", "C"]);

    const deleted = await executeOperation({
      query: DELETE_TASK,
      variables: { input: { id: tasks[1]?.id } },
    });
    expect(deleted.errors).toBeUndefined();

    const added = await addTask(list.id, "D");

    expect(added.errors).toBeUndefined();
    expect(added.data).toEqual({ addTask: { title: "D", position: 2, completed: false } });
    expect(await listTitles(list.id)).toEqual(["A", "C", "D"]);
    await expectDensePositions(list.id);
  });

  it("fails with NOT_FOUND when the list does not exist and creates nothing", async () => {
    const unknownListId = randomUUID();

    const result = await addTask(unknownListId, "Orphan");

    expect(result.data).toEqual({ addTask: null });
    expect(result.errors?.[0]?.extensions).toMatchObject({
      code: "NOT_FOUND",
      entity: "TaskList",
      id: unknownListId,
    });
    expect(await prisma.task.count()).toBe(0);
  });

  it("adds every task when many are added to the same list at once", async () => {
    const list = await createTaskList();
    const titles = Array.from({ length: 10 }, (_, i) => `T${i}`);

    const results = await Promise.all(titles.map((title) => addTask(list.id, title)));

    // The list lock makes concurrent adds wait for each other: none of them fails with CONFLICT.
    expect(results.map(outcome)).toEqual(titles.map(() => "ok"));
    expect((await listTitles(list.id)).sort()).toEqual([...titles].sort());
    await expectDensePositions(list.id);
  });
});
