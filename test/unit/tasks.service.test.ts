import { beforeEach, describe, expect, it } from "vitest";
import { ConflictError, NotFoundError } from "../../src/errors.js";
import { TasksService } from "../../src/services/tasks/tasks.service.js";
import { LIST_A, makeTask, makeTaskList, prismaError, TASK_ID } from "../helpers/fixtures.js";
import { createPrismaMock, type PrismaMock } from "../helpers/prisma-mock.js";

describe("TasksService", () => {
  let prisma: PrismaMock;
  let service: TasksService;

  beforeEach(() => {
    prisma = createPrismaMock();
    service = new TasksService(prisma);
  });

  describe("getById", () => {
    it("rejects with NOT_FOUND when the task does not exist", async () => {
      prisma.task.findUnique.mockResolvedValue(null);

      await expect(service.getById(TASK_ID)).rejects.toMatchObject({
        code: "NOT_FOUND",
        extensions: { entity: "Task", id: TASK_ID },
      });
    });
  });

  describe("listByTaskList", () => {
    it("does not look the list up when the page has tasks", async () => {
      prisma.task.findMany.mockResolvedValue([makeTask()]);

      await expect(service.listByTaskList({ taskListId: LIST_A })).resolves.toHaveLength(1);
      expect(prisma.taskList.findUnique).not.toHaveBeenCalled();
    });

    it("rejects with NOT_FOUND when the page is empty and the list does not exist", async () => {
      prisma.task.findMany.mockResolvedValue([]);
      prisma.taskList.findUnique.mockResolvedValue(null);

      await expect(service.listByTaskList({ taskListId: LIST_A })).rejects.toMatchObject({
        code: "NOT_FOUND",
        extensions: { entity: "TaskList", id: LIST_A },
      });
    });

    it("returns an empty page when the list exists but has no matching tasks", async () => {
      prisma.task.findMany.mockResolvedValue([]);
      prisma.taskList.findUnique.mockResolvedValue(makeTaskList());

      await expect(
        service.listByTaskList({ taskListId: LIST_A, completed: true }),
      ).resolves.toEqual([]);
    });
  });

  describe("create", () => {
    it("rejects with NOT_FOUND and writes nothing when the list does not exist", async () => {
      // The lock query returns the rows it locked: none, the list does not exist.
      prisma.$queryRaw.mockResolvedValue([]);

      const result = service.create({ taskListId: LIST_A, title: "Task" });

      await expect(result).rejects.toBeInstanceOf(NotFoundError);
      await expect(result).rejects.toMatchObject({
        code: "NOT_FOUND",
        extensions: { entity: "TaskList", id: LIST_A },
      });
      expect(prisma.task.create).not.toHaveBeenCalled();
    });

    it("locks the list, then appends the task at the end of it", async () => {
      prisma.$queryRaw.mockResolvedValue([{ id: LIST_A }]);
      prisma.task.count.mockResolvedValue(3);
      prisma.task.create.mockResolvedValue(makeTask({ position: 3 }));

      await service.create({ taskListId: LIST_A, title: "Task" });

      expect(prisma.$queryRaw).toHaveBeenCalledOnce();
      expect(prisma.task.count).toHaveBeenCalledWith({ where: { taskListId: LIST_A } });
      expect(prisma.task.create).toHaveBeenCalledWith({
        data: { taskListId: LIST_A, title: "Task", position: 3 },
      });
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: "ReadCommitted",
      });
    });

    it("runs the transaction again after a write conflict", async () => {
      prisma.$queryRaw.mockResolvedValue([{ id: LIST_A }]);
      prisma.task.count.mockResolvedValue(0);
      prisma.task.create.mockResolvedValue(makeTask({ position: 0 }));
      prisma.$transaction
        .mockRejectedValueOnce(prismaError("P2034"))
        .mockImplementation((fn) => fn(prisma));

      await expect(service.create({ taskListId: LIST_A, title: "Task" })).resolves.toMatchObject({
        position: 0,
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    });
  });

  describe("update", () => {
    it("rejects with NOT_FOUND when Prisma reports P2025", async () => {
      prisma.task.update.mockRejectedValue(prismaError("P2025"));

      const result = service.update({ id: TASK_ID, title: "New" });

      await expect(result).rejects.toBeInstanceOf(NotFoundError);
      await expect(result).rejects.toMatchObject({
        code: "NOT_FOUND",
        extensions: { entity: "Task", id: TASK_ID },
      });
    });

    it("leaves fields that are null out of the update", async () => {
      prisma.task.update.mockResolvedValue(makeTask({ title: "New" }));

      await service.update({ id: TASK_ID, title: "New", completed: null });

      expect(prisma.task.update).toHaveBeenCalledWith({
        where: { id: TASK_ID },
        data: { title: "New", completed: undefined },
      });
    });

    it("passes completed: false through instead of dropping it", async () => {
      prisma.task.update.mockResolvedValue(makeTask({ completed: false }));

      await service.update({ id: TASK_ID, completed: false });

      expect(prisma.task.update).toHaveBeenCalledWith({
        where: { id: TASK_ID },
        data: { title: undefined, completed: false },
      });
    });
  });

  describe("delete", () => {
    it("rejects with NOT_FOUND and does not shift positions when the task does not exist", async () => {
      prisma.task.findUnique.mockResolvedValue(null);

      const result = service.delete(TASK_ID);

      await expect(result).rejects.toMatchObject({
        code: "NOT_FOUND",
        extensions: { entity: "Task", id: TASK_ID },
      });
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(prisma.task.delete).not.toHaveBeenCalled();
      expect(prisma.task.updateMany).not.toHaveBeenCalled();
    });

    it("rejects with CONFLICT only after every retry hit a write conflict (P2034)", async () => {
      prisma.$transaction.mockRejectedValue(prismaError("P2034"));

      const result = service.delete(TASK_ID);

      await expect(result).rejects.toBeInstanceOf(ConflictError);
      await expect(result).rejects.toMatchObject({
        message: "Task was modified concurrently, please retry",
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(3);
    });

    it("locks the list, closes the gap after the deleted position and returns the id", async () => {
      prisma.task.findUnique.mockResolvedValue(makeTask({ taskListId: LIST_A, position: 2 }));
      prisma.$queryRaw.mockResolvedValue([{ id: LIST_A }]);

      const result = await service.delete(TASK_ID);

      expect(result).toBe(TASK_ID);
      expect(prisma.$queryRaw).toHaveBeenCalledOnce();
      expect(prisma.task.delete).toHaveBeenCalledWith({
        where: { id: TASK_ID },
        select: { id: true },
      });
      expect(prisma.task.updateMany).toHaveBeenCalledWith({
        where: { taskListId: LIST_A, position: { gt: 2 } },
        data: { position: { decrement: 1 } },
      });
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: "ReadCommitted",
      });
    });
  });
});
