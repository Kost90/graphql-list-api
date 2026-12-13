import { builder } from "../builder.js";
import { idSchema, titleSchema } from "../validations.js";

const AddTaskListInput = builder.inputType("AddTaskListInput", {
  description: "Input for `addTaskList`.",
  fields: (t) => ({
    title: t.string({
      required: true,
      validate: titleSchema,
      description: "Title of the list (1–200 characters, trimmed).",
    }),
  }),
});

const DeleteTaskListInput = builder.inputType("DeleteTaskListInput", {
  description: "Input for `deleteTaskList`.",
  fields: (t) => ({
    id: t.id({ required: true, validate: idSchema, description: "ID of the list to delete." }),
  }),
});

builder.mutationField("addTaskList", (t) =>
  t.prismaField({
    type: "TaskList",
    description: "Create an empty task list.",
    args: { input: t.arg({ type: AddTaskListInput, required: true }) },
    resolve: (query, _root, args, ctx) => ctx.services.taskListsService.create(args.input, query),
  }),
);

builder.mutationField("deleteTaskList", (t) =>
  t.field({
    type: "ID",
    description:
      "Delete a task list together with all its tasks. Returns the ID of the deleted list.",
    args: { input: t.arg({ type: DeleteTaskListInput, required: true }) },
    resolve: (_root, args, ctx) => ctx.services.taskListsService.delete(args.input.id),
  }),
);
