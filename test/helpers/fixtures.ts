import { Prisma, type Task, type TaskList } from "../../src/generated/prisma/client.js";

export const TASK_ID = "11111111-1111-4111-8111-111111111111";
export const LIST_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const LIST_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const CREATED_AT = new Date("2026-01-01T00:00:00.000Z");

/** A full Task row for mocked Prisma calls; override only what the test cares about. */
export function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: TASK_ID,
    title: "Task",
    completed: false,
    position: 0,
    taskListId: LIST_A,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  };
}

/** A full TaskList row for mocked Prisma calls. */
export function makeTaskList(overrides: Partial<TaskList> = {}): TaskList {
  return {
    id: LIST_A,
    title: "List",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  };
}

/** A known Prisma request error with the given code (P2025, P2002, P2034, ...). */
export function prismaError(code: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(`Prisma error ${code}`, {
    code,
    clientVersion: Prisma.prismaVersion.client,
  });
}
