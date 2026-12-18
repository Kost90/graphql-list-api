import { beforeEach, describe, expect, it } from "vitest";
import { BadUserInputError, NotFoundError } from "../../src/errors.js";
import { TasksService } from "../../src/services/tasks/tasks.service.js";
import { LIST_A, LIST_B, makeTask, TASK_ID } from "../helpers/fixtures.js";
import { createPrismaMock, type PrismaMock } from "../helpers/prisma-mock.js";

describe("TasksService.move (early branches)", () => {
  let prisma: PrismaMock;
  let service: TasksService;

  beforeEach(() => {
    prisma = createPrismaMock();
    service = new TasksService(prisma);
    // By default every list the move asks to lock exists.
    prisma.$queryRaw.mockResolvedValue([{ id: LIST_A }, { id: LIST_B }]);
  });

  /** A rejected move must not touch any positions. */
  function expectNoWrites(): void {
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(prisma.task.updateMany).not.toHaveBeenCalled();
    expect(prisma.task.update).not.toHaveBeenCalled();
  }

  it("locks the list and runs in a Read Committed transaction", async () => {
    prisma.task.findUnique.mockResolvedValue(makeTask({ position: 0 }));
    prisma.task.findUniqueOrThrow.mockResolvedValue(makeTask({ position: 0 }));

    await service.move({ id: TASK_ID, position: 0 });

    expect(prisma.$queryRaw).toHaveBeenCalledOnce();
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "ReadCommitted",
    });
  });

  it("runs the transaction again when the task was moved to another list before the lock", async () => {
    const inA = makeTask({ taskListId: LIST_A, position: 0 });
    // First run: read in A, but after the lock the task is in B. Second run: in A both times.
    prisma.task.findUnique
      .mockResolvedValueOnce(inA)
      .mockResolvedValueOnce(makeTask({ taskListId: LIST_B, position: 0 }))
      .mockResolvedValue(inA);
    prisma.task.findUniqueOrThrow.mockResolvedValue(inA);

    await expect(service.move({ id: TASK_ID, position: 0 })).resolves.toBe(inA);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it("rejects with NOT_FOUND when the task is deleted while waiting for the lock", async () => {
    prisma.task.findUnique.mockResolvedValueOnce(makeTask({ position: 0 })).mockResolvedValue(null);

    await expect(service.move({ id: TASK_ID, position: 0 })).rejects.toMatchObject({
      code: "NOT_FOUND",
      extensions: { entity: "Task", id: TASK_ID },
    });
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expectNoWrites();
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
    // The lock query finds only the source list.
    prisma.$queryRaw.mockResolvedValue([{ id: LIST_A }]);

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
    prisma.task.count.mockResolvedValue(3);
    const moved = makeTask({ taskListId: LIST_B, position: 3 });
    prisma.task.update.mockResolvedValue(moved);

    const result = await service.move({ id: TASK_ID, taskListId: LIST_B, position: 3 });

    expect(result).toBe(moved);
    // A tagged template: Prisma gets the SQL parts as an array, with no constraint name in them.
    expect(prisma.$executeRaw).toHaveBeenCalledWith(["SET CONSTRAINTS ALL DEFERRED"]);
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
