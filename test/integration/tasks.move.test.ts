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

  it("keeps positions dense when two moves hit the same list at once", async () => {
    const titles = ["A", "B", "C", "D", "E", "F"];
    const { list, tasks } = await seedTaskList(titles);
    const ids = tasks.map((task) => task.id);
    const outcomes: string[] = [];

    for (let round = 0; round < 10; round++) {
      const results = await Promise.all([
        executeOperation({
          query: MOVE_TASK,
          variables: { input: { id: ids[round % 6], position: (round + 3) % 6 } },
        }),
        executeOperation({
          query: MOVE_TASK,
          variables: { input: { id: ids[(round + 1) % 6], position: round % 6 } },
        }),
      ]);
      outcomes.push(...results.map(outcome));

      await expectDensePositions(list.id);
    }

    for (const result of outcomes) {
      expect(["ok", "CONFLICT"]).toContain(result);
    }

    expect(outcomes).toContain("ok");
    expect((await listTitles(list.id)).sort()).toEqual(titles);
  });
});
