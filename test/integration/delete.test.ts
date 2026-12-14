import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { expectDensePositions, listTitles, prisma, seedTaskList } from "../helpers/db.js";
import { executeOperation } from "../helpers/graphql.js";

/* GraphQL Queries */
const DELETE_TASK = `
  mutation DeleteTask($input: DeleteTaskInput!) {
    deleteTask(input: $input)
  }
`;

const DELETE_TASK_LIST = `
  mutation DeleteTaskList($input: DeleteTaskListInput!) {
    deleteTaskList(input: $input)
  }
`;

const TASK = `
  query Task($id: ID!) {
    task(id: $id) {
      id
    }
  }
`;

describe("deleteTask (integration)", () => {
  it("removes a task from the middle and closes the gap", async () => {
    const { list, tasks } = await seedTaskList(["A", "B", "C", "D"]);
    const b = tasks[1];

    const result = await executeOperation({
      query: DELETE_TASK,
      variables: { input: { id: b?.id } },
    });

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ deleteTask: b?.id });
    expect(await listTitles(list.id)).toEqual(["A", "C", "D"]);
    await expectDensePositions(list.id);
  });

  it("fails with NOT_FOUND for an unknown id and changes nothing", async () => {
    const { list } = await seedTaskList(["A", "B", "C"]);
    const unknownId = randomUUID();

    const result = await executeOperation({
      query: DELETE_TASK,
      variables: { input: { id: unknownId } },
    });

    expect(result.data).toEqual({ deleteTask: null });
    expect(result.errors?.[0]?.extensions).toMatchObject({
      code: "NOT_FOUND",
      entity: "Task",
      id: unknownId,
    });
    expect(await listTitles(list.id)).toEqual(["A", "B", "C"]);
    await expectDensePositions(list.id);
  });
});

describe("deleteTaskList (integration)", () => {
  it("deletes the list with all its tasks and leaves other lists untouched", async () => {
    const { list: doomed, tasks: doomedTasks } = await seedTaskList(["A", "B"], "Doomed");
    const { list: kept } = await seedTaskList(["X", "Y"], "Kept");

    const result = await executeOperation({
      query: DELETE_TASK_LIST,
      variables: { input: { id: doomed.id } },
    });

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ deleteTaskList: doomed.id });

    expect(await prisma.taskList.findUnique({ where: { id: doomed.id } })).toBeNull();
    expect(await prisma.task.count({ where: { taskListId: doomed.id } })).toBe(0);
    expect(await listTitles(kept.id)).toEqual(["X", "Y"]);

    const taskResult = await executeOperation({
      query: TASK,
      variables: { id: doomedTasks[0]?.id },
    });
    expect(taskResult.errors?.[0]?.extensions?.code).toBe("NOT_FOUND");
  });

  it("fails with NOT_FOUND for an unknown id", async () => {
    const { list } = await seedTaskList(["A"]);
    const unknownId = randomUUID();

    const result = await executeOperation({
      query: DELETE_TASK_LIST,
      variables: { input: { id: unknownId } },
    });

    expect(result.data).toEqual({ deleteTaskList: null });
    expect(result.errors?.[0]?.extensions).toMatchObject({
      code: "NOT_FOUND",
      entity: "TaskList",
      id: unknownId,
    });
    expect(await listTitles(list.id)).toEqual(["A"]);
  });
});
