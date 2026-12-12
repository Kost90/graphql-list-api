import { builder } from "../builder.js";
import { idSchema, titleSchema } from "../validations.js";

const AddTaskListInput = builder.inputType("AddTaskListInput", {
  fields: (t) => ({ title: t.string({ required: true, validate: titleSchema }) }),
});

const DeleteTaskListInput = builder.inputType("DeleteTaskListInput", {
  fields: (t) => ({ id: t.id({ required: true, validate: idSchema }) }),
});

/** Create an empty task list. */
builder.mutationField("addTaskList", (t) =>
  t.prismaField({
    type: "TaskList",
    args: { input: t.arg({ type: AddTaskListInput, required: true }) },
    resolve: (query, _root, args, ctx) => ctx.services.taskListsService.create(args.input, query),
  }),
);

/** Delete a task list together with its tasks. Returns its id. */
builder.mutationField("deleteTaskList", (t) =>
  t.field({
    type: "ID",
    args: { input: t.arg({ type: DeleteTaskListInput, required: true }) },
    resolve: (_root, args, ctx) => ctx.services.taskListsService.delete(args.input.id),
  }),
);
