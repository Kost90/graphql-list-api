import * as z from "zod";

export const idSchema = z.uuid();
export const titleSchema = z.string().trim().min(1).max(200);
export const positionSchema = z.int().min(0);
export const completedSchema = z.boolean().nullish();

// Task lists

export const addTaskListInputSchema = z.strictObject({
  title: titleSchema,
});
export type AddTaskListInput = z.output<typeof addTaskListInputSchema>;

export const deleteTaskListInputSchema = z.strictObject({
  id: idSchema,
});

// Tasks

export const addTaskInputSchema = z.strictObject({
  taskListId: idSchema,
  title: titleSchema,
});
export type AddTaskInput = z.output<typeof addTaskInputSchema>;

export const updateTaskInputSchema = z
  .strictObject({
    id: idSchema,
    title: titleSchema.nullish(),
    completed: completedSchema,
  })
  .refine((d) => d.title != null || d.completed != null, {
    error: "At least one field (title or completed) must be provided",
  });
export type UpdateTaskInput = z.output<typeof updateTaskInputSchema>;

export const moveTaskInputSchema = z.strictObject({
  id: idSchema,
  // Omitted or null: the task stays in its current list.
  taskListId: idSchema.nullish(),
  position: positionSchema,
});
export type MoveTaskInput = z.output<typeof moveTaskInputSchema>;

export const deleteTaskInputSchema = z.strictObject({
  id: idSchema,
});
