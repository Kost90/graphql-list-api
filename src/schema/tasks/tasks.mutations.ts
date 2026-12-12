import { builder } from "../builder.js";
import { idSchema, titleSchema, updateTaskInputSchema } from "../validations.js";

const AddTaskInput = builder.inputType("AddTaskInput", {
  fields: (t) => ({
    taskListId: t.id({ required: true, validate: idSchema }),
    title: t.string({ required: true, validate: titleSchema }),
  }),
});

const UpdateTaskInput = builder.inputType("UpdateTaskInput", {
  fields: (t) => ({
    id: t.id({ required: true, validate: idSchema }),
    title: t.string(),
    completed: t.boolean(),
  }),
});

/** Append new task to the end of the list*/
builder.mutationField("addTask", (t) =>
  t.prismaField({
    type: "Task",
    args: { input: t.arg({ type: AddTaskInput, required: true }) },
    resolve: (query, _root, args, ctx) => ctx.services.tasksService.create(args.input, query),
  }),
);

/** Update task title and/or completed status*/
builder.mutationField("updateTask", (t) =>
  t.prismaField({
    type: "Task",
    args: {
      input: t.arg({
        required: true,
        type: UpdateTaskInput,
        validate: updateTaskInputSchema,
      }),
    },
    resolve: (query, _root, args, ctx) => ctx.services.tasksService.update(args.input, query),
  }),
);
