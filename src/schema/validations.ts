import * as z from "zod";

export const idSchema = z.uuid();
export const titleSchema = z.string().trim().min(1).max(200);
export const positionSchema = z.int().min(0);

export const updateTaskInputSchema = z
  .object({
    id: idSchema,
    title: titleSchema.nullish(),
    completed: z.boolean().nullish(),
  })
  .refine((d) => d.title != null || d.completed != null, {
    error: "At least one field (title or completed) must be provided",
  });

export const moveTaskInputSchema = z.object({
  id: idSchema,
  // Omitted or null: the task stays in its current list.
  taskListId: idSchema.nullish(),
  position: positionSchema,
});
