import { beforeEach, describe, expect, it } from "vitest";
import { BadUserInputError, NotFoundError } from "../../src/errors.js";
import { TasksService } from "../../src/services/tasks/tasks.service.js";
import { LIST_A, LIST_B, makeTask, makeTaskList, TASK_ID } from "../helpers/fixtures.js";
import { createPrismaMock, type PrismaMock } from "../helpers/prisma-mock.js";

describe("TasksService.move (early branches)", () => {
  let prisma: PrismaMock;
  let service: TasksService;

  beforeEach(() => {
    prisma = createPrismaMock();
    service = new TasksService(prisma);
  });

  /** A rejected move must not touch any positions. */
  function expectNoWrites(): void {
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(prisma.task.updateMany).not.toHaveBeenCalled();
    expect(prisma.task.update).not.toHaveBeenCalled();
  }

  it("runs in a Serializable transaction", async () => {
    prisma.task.findUnique.mockResolvedValue(makeTask({ position: 0 }));
    prisma.task.findUniqueOrThrow.mockResolvedValue(makeTask({ position: 0 }));

    await service.move({ id: TASK_ID, position: 0 });

    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "Serializable",
    });
  });

  it("rejects with NOT_FOUND when the task does not exist", async () => {
    prisma.task.findUnique.mockResolvedValue(null);

    const result = service.move({ id: TASK_ID, position: 0 });

    await expect(result).rejects.toBeInstanceOf(NotFoundError);
    await expect(result).rejects.toMatchObject({
      code: "NOT_FOUND",
      extensions: { entity: "Task", id: TASK_ID },
    });
    expectNoWrites();
  });

  it("rejects with NOT_FOUND when the target list does not exist", async () => {
    prisma.task.findUnique.mockResolvedValue(makeTask({ taskListId: LIST_A }));
    prisma.taskList.findUnique.mockResolvedValue(null);

    const result = service.move({ id: TASK_ID, taskListId: LIST_B, position: 0 });

    await expect(result).rejects.toMatchObject({
      code: "NOT_FOUND",
      extensions: { entity: "TaskList", id: LIST_B },
    });
    expectNoWrites();
  });

  it("rejects with BAD_USER_INPUT when position is past the end of the list", async () => {
    prisma.task.findUnique.mockResolvedValue(makeTask({ position: 0 }));
    prisma.task.count.mockResolvedValue(3);

    const result = service.move({ id: TASK_ID, position: 4 });

    await expect(result).rejects.toBeInstanceOf(BadUserInputError);
    await expect(result).rejects.toMatchObject({
      code: "BAD_USER_INPUT",
      extensions: { position: 4, maxPosition: 3 },
    });

    expect(prisma.task.count).toHaveBeenCalledWith({
      where: { taskListId: LIST_A, id: { not: TASK_ID } },
    });
    expectNoWrites();
  });

  it("returns the task without writing when it is already at that position", async () => {
    const task = makeTask({ position: 2 });
    prisma.task.findUnique.mockResolvedValue(task);
    prisma.task.findUniqueOrThrow.mockResolvedValue(task);

    const result = await service.move({ id: TASK_ID, position: 2 });

    expect(result).toBe(task);
    expect(prisma.task.count).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it("accepts position equal to the number of other tasks (move to the end)", async () => {
    prisma.task.findUnique.mockResolvedValue(makeTask({ taskListId: LIST_A, position: 0 }));
    prisma.taskList.findUnique.mockResolvedValue(makeTaskList({ id: LIST_B }));
    prisma.task.count.mockResolvedValue(3);
    const moved = makeTask({ taskListId: LIST_B, position: 3 });
    prisma.task.update.mockResolvedValue(moved);

    const result = await service.move({ id: TASK_ID, taskListId: LIST_B, position: 3 });

    expect(result).toBe(moved);
    expect(prisma.$executeRawUnsafe).toHaveBeenCalledWith(
      `SET CONSTRAINTS "Task_taskListId_position_key" DEFERRED`,
    );
    // Close the gap in the source list, then make room in the target list.
    expect(prisma.task.updateMany).toHaveBeenNthCalledWith(1, {
      where: { taskListId: LIST_A, position: { gt: 0 } },
      data: { position: { decrement: 1 } },
    });
    expect(prisma.task.updateMany).toHaveBeenNthCalledWith(2, {
      where: { taskListId: LIST_B, position: { gte: 3 } },
      data: { position: { increment: 1 } },
    });
    expect(prisma.task.update).toHaveBeenCalledWith({
      where: { id: TASK_ID },
      data: { taskListId: LIST_B, position: 3 },
    });
  });
});
