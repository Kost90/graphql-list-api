import {
  BadUserInputError,
  mapPrismaError,
  NotFoundError,
  RetryTransactionError,
} from "../../errors.js";
import { Prisma, type PrismaClient, type Task } from "../../generated/prisma/client.js";
import type { AddTaskInput, MoveTaskInput, UpdateTaskInput } from "../../schema/validations.js";
import { withRetry } from "../with-retry.js";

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

/**
 * Options of every transaction that changes positions. Such a transaction first locks its task
 * lists (`lockTaskLists`), so writes to one list run one after another instead of failing.
 *
 * READ COMMITTED, not SERIALIZABLE: each statement sees the rows committed before it started,
 * including the work of the transaction whose lock we waited for. Under SERIALIZABLE (and
 * REPEATABLE READ) the snapshot is taken at the first statement, that is before the lock is
 * granted, so `count()` and the shifts would read stale positions.
 */
const POSITION_TX_OPTIONS: { isolationLevel: Prisma.TransactionIsolationLevel } = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
};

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
      return await withRetry(() =>
        this._prisma.$transaction(async (tx) => {
          await this.lockTaskLists(tx, [taskListId]);

          const position = await tx.task.count({ where: { taskListId } });
          return tx.task.create({
            ...query,
            data: { taskListId, title, position },
          });
        }, POSITION_TX_OPTIONS),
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
      return await withRetry(() =>
        this._prisma.$transaction(async (tx) => {
          const task = await this.lockTask(tx, id);
          await tx.task.delete({ where: { id }, select: { id: true } });
          await this.closeGap(tx, task.taskListId, task.position);
          return id;
        }, POSITION_TX_OPTIONS),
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
      return await withRetry(() =>
        this._prisma.$transaction(async (tx) => {
          // Locks the source list and the target list; NOT_FOUND if either does not exist.
          const task = await this.lockTask(tx, id, taskListId);

          const sourceListId = task.taskListId;
          const oldPosition = task.position;
          const targetListId = taskListId ?? sourceListId;
          const sameList = targetListId === sourceListId;

          // Nothing to change.
          if (sameList && position === oldPosition) {
            return tx.task.findUniqueOrThrow({ ...query, where: { id } });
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

          // Until the task gets its new position at the end, it shares a position with a shifted
          // task. Check the deferrable (taskListId, position) unique at commit instead of after
          // each statement. ALL, not the constraint's name: the name is generated by the
          // migration, and it is the only deferrable constraint in the schema.
          await tx.$executeRaw`SET CONSTRAINTS ALL DEFERRED`;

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
        }, POSITION_TX_OPTIONS),
      );
    } catch (error) {
      throw mapPrismaError(error, { entity: "Task", id });
    }
  }

  /**
   * Lock the list of task `id`, and `otherListId` if given, then read the task under that lock.
   *
   * Which list to lock is only known from a read made before the lock is taken. If the task was
   * moved to another list in between, the wrong list is locked: throw RetryTransactionError so
   * that `withRetry` runs the whole transaction again. Rows of Task are never locked before
   * TaskList rows: every other transaction locks the list first, and the opposite order would
   * deadlock with them.
   */
  private async lockTask(
    tx: Prisma.TransactionClient,
    id: string,
    otherListId?: string | null,
  ): Promise<{ taskListId: string; position: number }> {
    const before = await tx.task.findUnique({ where: { id }, select: { taskListId: true } });
    if (!before) throw new NotFoundError("Task", id);

    const listIds = new Set([before.taskListId, otherListId ?? before.taskListId]);
    await this.lockTaskLists(tx, [...listIds]);

    const task = await tx.task.findUnique({
      where: { id },
      select: { taskListId: true, position: true },
    });
    // Deleted while we waited for the lock.
    if (!task) throw new NotFoundError("Task", id);
    if (task.taskListId !== before.taskListId) {
      throw new RetryTransactionError(`Task ${id} was moved to another list`);
    }
    return task;
  }

  /**
   * Lock the rows of the given task lists until the transaction ends, and reject with NOT_FOUND
   * if one of them does not exist. Rows are locked in ID order, so two transactions that lock
   * the same two lists (moves A→B and B→A) wait for each other instead of deadlocking.
   */
  private async lockTaskLists(tx: Prisma.TransactionClient, ids: string[]): Promise<void> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "TaskList" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;

    const found = new Set(rows.map((row) => row.id));
    const missing = ids.find((id) => !found.has(id));
    if (missing !== undefined) throw new NotFoundError("TaskList", missing);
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
