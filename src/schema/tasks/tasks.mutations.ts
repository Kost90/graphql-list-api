import { builder } from "../builder.js";
import {
  addTaskInputSchema,
  deleteTaskInputSchema,
  moveTaskInputSchema,
  updateTaskInputSchema,
} from "../validations.js";

const AddTaskInput = builder.inputType("AddTaskInput", {
  description: "Input for `addTask`.",
  validate: addTaskInputSchema,
  fields: (t) => ({
    taskListId: t.id({
      required: true,
      description: "ID (UUID) of the list to add the task to.",
    }),
    title: t.string({
      required: true,
      description: "Title of the task (1–200 characters, trimmed).",
    }),
  }),
});

const UpdateTaskInput = builder.inputType("UpdateTaskInput", {
  description: "Input for `updateTask`. At least one of `title` or `completed` must be provided.",
  validate: updateTaskInputSchema,
  fields: (t) => ({
    id: t.id({
      required: true,
      description: "ID (UUID) of the task to update.",
    }),
    title: t.string({
      description: "New title (1–200 characters, trimmed). Omit to keep the current one.",
    }),
    completed: t.boolean({
      description: "New completion status. Omit to keep the current one.",
    }),
  }),
});

const MoveTaskInput = builder.inputType("MoveTaskInput", {
  description: "Input for `moveTask`.",
  validate: moveTaskInputSchema,
  fields: (t) => ({
    id: t.id({
      required: true,
      description: "ID (UUID) of the task to move.",
    }),
    taskListId: t.id({
      description:
        "ID (UUID) of the destination list. Omit to reorder the task within its current list.",
    }),
    position: t.int({
      required: true,
      description:
        "0-based index the task will have in the destination list after the move. Must be between 0 and the number of other tasks in that list; the upper bound puts the task at the end. Out-of-range values are rejected with BAD_USER_INPUT.",
    }),
  }),
});

const DeleteTaskInput = builder.inputType("DeleteTaskInput", {
  description: "Input for `deleteTask`.",
  validate: deleteTaskInputSchema,
  fields: (t) => ({
    id: t.id({
      required: true,
      description: "ID (UUID) of the task to delete.",
    }),
  }),
});

builder.mutationField("addTask", (t) =>
  t.prismaField({
    type: "Task",
    description: "Append a new task to the end of a list.",
    args: { input: t.arg({ type: AddTaskInput, required: true }) },
    resolve: (query, _root, args, ctx) => ctx.services.tasksService.create(args.input, query),
  }),
);

builder.mutationField("updateTask", (t) =>
  t.prismaField({
    type: "Task",
    description:
      "Update the title and/or completion status of a task. At least one of them must be provided. The task's position does not change.",
    args: { input: t.arg({ type: UpdateTaskInput, required: true }) },
    resolve: (query, _root, args, ctx) => ctx.services.tasksService.update(args.input, query),
  }),
);

builder.mutationField("moveTask", (t) =>
  t.prismaField({
    type: "Task",
    description:
      "Move a task to a new position within its list, or into another list at a given position. Other tasks shift so that positions in both lists stay 0..n-1. Returns the moved task.",
    args: { input: t.arg({ type: MoveTaskInput, required: true }) },
    resolve: (query, _root, args, ctx) => ctx.services.tasksService.move(args.input, query),
  }),
);

builder.mutationField("deleteTask", (t) =>
  t.field({
    type: "ID",
    description:
      "Delete a task. Tasks after it move up by one, so positions stay 0..n-1. Returns the ID of the deleted task.",
    args: { input: t.arg({ type: DeleteTaskInput, required: true }) },
    resolve: (_root, args, ctx) => ctx.services.tasksService.delete(args.input.id),
  }),
);
