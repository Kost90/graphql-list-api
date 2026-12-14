import { BadUserInputError, mapPrismaError, NotFoundError } from "../../errors.js";
import type { Prisma, PrismaClient, Task } from "../../generated/prisma/client.js";
import type { AddTaskInput, MoveTaskInput, UpdateTaskInput } from "../../schema/validations.js";

type TaskQuery = Pick<Prisma.TaskFindManyArgs, "include" | "select">;
type TaskPageQuery = Pick<
  Prisma.TaskFindManyArgs,
  "include" | "select" | "take" | "skip" | "cursor"
>;

// Query arguments types.
type ListByTaskListInput = {
  taskListId: string;
  completed?: boolean | null;
};

const DEFER_POSITION_UNIQUE_SQL = `SET CONSTRAINTS "Task_taskListId_position_key" DEFERRED`;

export class TasksService {
  private readonly _prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this._prisma = prisma;
  }

  /** Return a page of tasks of a list, ordered by position. */
  async listByTaskList(input: ListByTaskListInput, query: TaskPageQuery = {}): Promise<Task[]> {
    try {
      const tasks = await this._prisma.task.findMany({
        ...query,
        where: {
          taskListId: input.taskListId,
          completed: input.completed ?? undefined,
        },
        orderBy: { position: "asc" },
      });

      if (tasks.length === 0) {
        const list = await this._prisma.taskList.findUnique({
          where: { id: input.taskListId },
          select: { id: true },
        });
        if (!list) throw new NotFoundError("TaskList", input.taskListId);
      }

      return tasks;
    } catch (error) {
      throw mapPrismaError(error, { entity: "TaskList", id: input.taskListId });
    }
  }

  /** Return a task by id. */
  async getById(id: string, query: TaskQuery = {}): Promise<Task> {
    try {
      const task = await this._prisma.task.findUnique({
        ...query,
        where: { id },
      });

      if (!task) throw new NotFoundError("Task", id);
      return task;
    } catch (error) {
      throw mapPrismaError(error, { entity: "Task", id });
    }
  }

  /** Append a task to the end of a list. */
  async create({ taskListId, title }: AddTaskInput, query: TaskQuery = {}): Promise<Task> {
    try {
      return await this._prisma.$transaction(
        async (tx) => {
          const list = await tx.taskList.findUnique({
            where: { id: taskListId },
            select: { id: true },
          });
          if (!list) throw new NotFoundError("TaskList", taskListId);

          const position = await tx.task.count({ where: { taskListId } });
          return tx.task.create({
            ...query,
            data: { taskListId, title, position },
          });
        },
        { isolationLevel: "Serializable" },
      );
    } catch (error) {
      throw mapPrismaError(error, { entity: "Task" });
    }
  }

  /** Update a task.*/
  async update({ id, title, completed }: UpdateTaskInput, query: TaskQuery = {}): Promise<Task> {
    try {
      // If task not found, prisma will send an error - P2025 and "mapPrismaError" will catch it.
      return await this._prisma.task.update({
        ...query,
        where: { id },
        data: { title: title ?? undefined, completed: completed ?? undefined },
      });
    } catch (error) {
      throw mapPrismaError(error, { entity: "Task", id });
    }
  }

  /** Delete task and close position gap after deleting.*/
  async delete(id: string): Promise<string> {
    try {
      return await this._prisma.$transaction(
        async (tx) => {
          const deleted = await tx.task.delete({
            where: { id },
            select: { id: true, taskListId: true, position: true },
          });
          await this.closeGap(tx, deleted.taskListId, deleted.position);
          return deleted.id;
        },
        { isolationLevel: "Serializable" },
      );
    } catch (error) {
      throw mapPrismaError(error, { entity: "Task", id });
    }
  }

  /**
   * Move a task to `position` in its own list, or in `taskListId` if given.
   * `position` is the task's index after the move; other tasks shift so that
   * positions in both lists stay 0..n-1.
   */
  async move({ id, taskListId, position }: MoveTaskInput, query: TaskQuery = {}): Promise<Task> {
    try {
      return await this._prisma.$transaction(
        async (tx) => {
          const task = await tx.task.findUnique({
            where: { id },
            select: { taskListId: true, position: true },
          });

          if (!task) throw new NotFoundError("Task", id);

          const sourceListId = task.taskListId;
          const oldPosition = task.position;
          const targetListId = taskListId ?? sourceListId;
          const sameList = targetListId === sourceListId;

          // Nothing to change.
          if (sameList && position === oldPosition) {
            return tx.task.findUniqueOrThrow({ ...query, where: { id } });
          }

          if (!sameList) {
            const list = await tx.taskList.findUnique({
              where: { id: targetListId },
              select: { id: true },
            });
            if (!list) throw new NotFoundError("TaskList", targetListId);
          }

          // Valid positions are 0..number of other tasks in the target list (the last one appends).
          const maxPosition = await tx.task.count({
            where: { taskListId: targetListId, id: { not: id } },
          });
          if (position > maxPosition) {
            throw new BadUserInputError(`Position must be between 0 and ${maxPosition}`, {
              details: { position, maxPosition },
            });
          }

          // Until the task gets its new position below, it shares a position with a shifted
          // task. Check uniqueness at commit instead of after each statement. Without this a
          // temporary slot is needed, and parallel moves in one list deadlock on that slot.
          await tx.$executeRawUnsafe(DEFER_POSITION_UNIQUE_SQL);

          if (!sameList) {
            await this.closeGap(tx, sourceListId, oldPosition);
            await tx.task.updateMany({
              where: { taskListId: targetListId, position: { gte: position } },
              data: { position: { increment: 1 } },
            });
          } else if (position > oldPosition) {
            // Moving down: tasks between the old and new place move up by one.
            await tx.task.updateMany({
              where: {
                taskListId: sourceListId,
                position: { gt: oldPosition, lte: position },
              },
              data: { position: { decrement: 1 } },
            });
          } else {
            // Moving up: tasks between the new and old place move down by one.
            await tx.task.updateMany({
              where: {
                taskListId: sourceListId,
                position: { gte: position, lt: oldPosition },
              },
              data: { position: { increment: 1 } },
            });
          }

          return tx.task.update({
            ...query,
            where: { id },
            data: { taskListId: targetListId, position },
          });
        },
        { isolationLevel: "Serializable" },
      );
    } catch (error) {
      throw mapPrismaError(error, { entity: "Task", id });
    }
  }

  /** Shift tasks after `position` up by one, closing the gap left by a removed task. */
  private async closeGap(
    tx: Prisma.TransactionClient,
    taskListId: string,
    position: number,
  ): Promise<void> {
    await tx.task.updateMany({
      where: { taskListId, position: { gt: position } },
      data: { position: { decrement: 1 } },
    });
  }
}
