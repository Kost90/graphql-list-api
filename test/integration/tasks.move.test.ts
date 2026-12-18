import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { expectDensePositions, listTitles, seedTaskList } from "../helpers/db.js";
import { executeOperation, outcome } from "../helpers/graphql.js";

/** GraphQL query*/
const MOVE_TASK = `
mutation MoveTask($input: MoveTaskInput!) {
    moveTask(input: $input) { id title position taskListId }
  }
`;

const ADD_TASK = `
  mutation AddTask($input: AddTaskInput!) {
    addTask(input: $input) { id }
  }
`;

const DELETE_TASK = `
  mutation DeleteTask($input: DeleteTaskInput!) {
    deleteTask(input: $input)
  }
`;

function moveTask(input: { id: string | undefined; position: number; taskListId?: string }) {
  return executeOperation({ query: MOVE_TASK, variables: { input } });
}

function addTask(taskListId: string, title: string) {
  return executeOperation({ query: ADD_TASK, variables: { input: { taskListId, title } } });
}

function deleteTask(id: string | undefined) {
  return executeOperation({ query: DELETE_TASK, variables: { input: { id } } });
}

describe("moveTask (integration)", () => {
  it("moves a task down within its list and shifts the tasks in between", async () => {
    const { list, tasks } = await seedTaskList(["A", "B", "C", "D"]);
    const b = tasks[1];

    const result = await executeOperation({
      query: MOVE_TASK,
      variables: { input: { id: b?.id, position: 3 } },
    });

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      moveTask: {
        id: b?.id,
        title: b?.title,
        position: 3,
        taskListId: b?.taskListId,
      },
    });

    expect(await listTitles(list.id)).toEqual(["A", "C", "D", "B"]);
    await expectDensePositions(list.id);
  });

  it("moves a task up within its list and shifts the tasks in between", async () => {
    const { list, tasks } = await seedTaskList(["A", "B", "C", "D"]);
    const c = tasks[2];

    const result = await executeOperation({
      query: MOVE_TASK,
      variables: { input: { id: c?.id, position: 0 } },
    });

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      moveTask: {
        id: c?.id,
        title: c?.title,
        position: 0,
        taskListId: c?.taskListId,
      },
    });

    expect(await listTitles(list.id)).toEqual(["C", "A", "B", "D"]);
    await expectDensePositions(list.id);
  });

  it("moves task to a different list and shifts the task in both lists", async () => {
    const { list: sourceList, tasks: sourceTasks } = await seedTaskList(["A", "B", "C", "D"]);
    const { list: targetList } = await seedTaskList(["E", "F", "G"]);

    const b = sourceTasks[1];

    const result = await executeOperation({
      query: MOVE_TASK,
      variables: { input: { id: b?.id, position: 0, taskListId: targetList.id } },
    });

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      moveTask: {
        id: b?.id,
        title: b?.title,
        position: 0,
        taskListId: targetList.id,
      },
    });

    expect(await listTitles(sourceList.id)).toEqual(["A", "C", "D"]);
    await expectDensePositions(sourceList.id);
    expect(await listTitles(targetList.id)).toEqual(["B", "E", "F", "G"]);
    await expectDensePositions(targetList.id);
  });

  it("should throw an error when task id not found", async () => {
    await seedTaskList(["A", "B", "C", "D"]);

    const result = await executeOperation({
      query: MOVE_TASK,
      variables: { input: { id: randomUUID(), position: 1 } },
    });

    expect(result.data).toEqual({ moveTask: null });
    expect(result.errors?.[0]?.extensions?.code).toEqual("NOT_FOUND");
  });

  it("applies every move when two moves hit the same list at once", async () => {
    const titles = ["A", "B", "C", "D", "E", "F"];
    const { list, tasks } = await seedTaskList(titles);
    const ids = tasks.map((task) => task.id);
    const outcomes: string[] = [];

    for (let round = 0; round < 10; round++) {
      const results = await Promise.all([
        moveTask({ id: ids[round % 6], position: (round + 3) % 6 }),
        moveTask({ id: ids[(round + 1) % 6], position: round % 6 }),
      ]);
      outcomes.push(...results.map(outcome));

      await expectDensePositions(list.id);
    }

    // The list lock makes concurrent moves wait for each other: none of them fails with CONFLICT.
    expect(outcomes).toEqual(outcomes.map(() => "ok"));
    expect((await listTitles(list.id)).sort()).toEqual(titles);
  });

  it("does not deadlock when tasks are moved between two lists in opposite directions", async () => {
    const { list: listA, tasks: tasksA } = await seedTaskList(["A1", "A2", "A3", "A4"], "A");
    const { list: listB, tasks: tasksB } = await seedTaskList(["B1", "B2", "B3", "B4"], "B");

    // A→B and B→A at the same time: each locks both lists. Without a fixed lock order one
    // would hold A and wait for B while the other holds B and waits for A.
    const results = await Promise.all(
      [0, 1, 2, 3].flatMap((i) => [
        moveTask({ id: tasksA[i]?.id, taskListId: listB.id, position: 0 }),
        moveTask({ id: tasksB[i]?.id, taskListId: listA.id, position: 0 }),
      ]),
    );

    expect(results.map(outcome)).toEqual(results.map(() => "ok"));
    expect((await listTitles(listA.id)).sort()).toEqual(["B1", "B2", "B3", "B4"]);
    expect((await listTitles(listB.id)).sort()).toEqual(["A1", "A2", "A3", "A4"]);
    await expectDensePositions(listA.id);
    await expectDensePositions(listB.id);
  });

  it("keeps a list consistent when adds, moves and deletes hit it at once", async () => {
    const { list, tasks } = await seedTaskList(["A", "B", "C", "D", "E", "F"]);

    const results = await Promise.all([
      moveTask({ id: tasks[0]?.id, position: 5 }),
      deleteTask(tasks[2]?.id),
      addTask(list.id, "G"),
      moveTask({ id: tasks[5]?.id, position: 0 }),
      deleteTask(tasks[3]?.id),
      addTask(list.id, "H"),
    ]);

    // A move may target a position that a concurrent delete has just removed; that is the
    // client's input being out of range now, not a server error.
    for (const result of results) {
      expect(["ok", "BAD_USER_INPUT"]).toContain(outcome(result));
    }
    expect((await listTitles(list.id)).sort()).toEqual(["A", "B", "E", "F", "G", "H"]);
    await expectDensePositions(list.id);
  });
});
