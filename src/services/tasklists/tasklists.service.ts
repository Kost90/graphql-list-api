import { mapPrismaError } from "../../errors.js";
import type { Prisma, PrismaClient, TaskList } from "../../generated/prisma/client.js";
import type { AddTaskListInput } from "../../schema/validations.js";

/** What Pothos passes for a single list: the fields and relations the query selects. */
type TaskListQuery = Pick<Prisma.TaskListDefaultArgs, "select" | "include">;
/** What Pothos passes for a page of the taskLists connection: the selection plus the page. */
type TaskListPageQuery = Pick<
  Prisma.TaskListFindManyArgs,
  "select" | "include" | "take" | "skip" | "cursor"
>;

export class TaskListsService {
  private readonly _prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this._prisma = prisma;
  }

  /**
   * Return a page of task lists, oldest first. `id` breaks ties of `createdAt` (lists created in
   * one statement share it), so the order is total and a cursor never skips or repeats a list.
   */
  async getTaskLists(query: TaskListPageQuery = {}): Promise<TaskList[]> {
    try {
      return await this._prisma.taskList.findMany({
        ...query,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
    } catch (error) {
      throw mapPrismaError(error, { entity: "TaskList" });
    }
  }

  /** Create an empty task list. */
  async create({ title }: AddTaskListInput, query: TaskListQuery = {}): Promise<TaskList> {
    try {
      return await this._prisma.taskList.create({ ...query, data: { title } });
    } catch (error) {
      throw mapPrismaError(error, { entity: "TaskList" });
    }
  }

  /** Delete a task list. Its tasks are deleted by the database - cascade. */
  async delete(id: string): Promise<string> {
    try {
      const deleted = await this._prisma.taskList.delete({
        where: { id },
        select: { id: true },
      });
      return deleted.id;
    } catch (error) {
      throw mapPrismaError(error, { entity: "TaskList", id });
    }
  }
}
