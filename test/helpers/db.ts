import { expect } from "vitest";
import { prisma } from "../../src/db.js";
import type { Task, TaskList } from "../../src/generated/prisma/client.js";

/** The app's own Prisma client; in the integration project it points at the test database. */
export { prisma };

/** Delete all rows. Called before each integration test. */
export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE "Task", "TaskList" RESTART IDENTITY CASCADE`);
}

/** Create an empty task list. */
export function createTaskList(title = "List"): Promise<TaskList> {
  return prisma.taskList.create({ data: { title } });
}

/**
 * Create a list with one task per title, at positions 0..n-1 in the given order.
 * `tasks` is returned in the same order, so `tasks[i].position === i`.
 */
export async function seedTaskList(
  titles: readonly string[],
  listTitle = "List",
): Promise<{ list: TaskList; tasks: Task[] }> {
  const list = await createTaskList(listTitle);
  const tasks = await prisma.task.createManyAndReturn({
    data: titles.map((title, position) => ({ title, position, taskListId: list.id })),
  });
  tasks.sort((a, b) => a.position - b.position);
  return { list, tasks };
}

/** Task titles of a list, ordered by position. */
export async function listTitles(taskListId: string): Promise<string[]> {
  const tasks = await prisma.task.findMany({
    where: { taskListId },
    orderBy: { position: "asc" },
    select: { title: true },
  });
  return tasks.map((task) => task.title);
}

/** Assert that positions in a list are exactly 0..n-1: no gaps, no duplicates. */
export async function expectDensePositions(taskListId: string): Promise<void> {
  const tasks = await prisma.task.findMany({
    where: { taskListId },
    orderBy: { position: "asc" },
    select: { position: true },
  });
  const positions = tasks.map((task) => task.position);
  expect(positions, `positions of list ${taskListId}`).toEqual(positions.map((_, i) => i));
}
