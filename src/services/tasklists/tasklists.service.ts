import { mapPrismaError } from "../../errors.js";
import type { Prisma, PrismaClient, TaskList } from "../../generated/prisma/client.js";
import type { AddTaskListInput } from "../../schema/validations.js";

type TaskListsQuery = Pick<Prisma.TaskListDefaultArgs, "select" | "include">;

export class TaskListsService {
  private readonly _prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this._prisma = prisma;
  }

  /** Return all task lists, oldest first. */
  async getTaskLists(query: TaskListsQuery = {}): Promise<TaskList[]> {
    try {
      return await this._prisma.taskList.findMany({
        ...query,
        orderBy: { createdAt: "asc" },
      });
    } catch (error) {
      throw mapPrismaError(error, { entity: "TaskList" });
    }
  }

  /** Create an empty task list. */
  async create({ title }: AddTaskListInput, query: TaskListsQuery = {}): Promise<TaskList> {
    try {
      return await this._prisma.taskList.create({ ...query, data: { title } });
    } catch (error) {
      throw mapPrismaError(error, { entity: "TaskList" });
    }
  }

  /** Delete a task list. Its tasks are deleted by the database - cascade. */
  async delete(id: string): Promise<string> {
    try {
      const deleted = await this._prisma.taskList.delete({ where: { id }, select: { id: true } });
      return deleted.id;
    } catch (error) {
      throw mapPrismaError(error, { entity: "TaskList", id });
    }
  }
}
