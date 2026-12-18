import { builder, connectionComplexity } from "../builder.js";
import { completedSchema, idSchema } from "../validations.js";

builder.queryField("tasks", (t) =>
  t.prismaConnection({
    type: "Task",
    cursor: "id",
    complexity: connectionComplexity,
    description:
      "Tasks of a list ordered by position, cursor-paginated. Can be filtered by completion status.",
    args: {
      taskListId: t.arg.id({
        required: true,
        validate: idSchema,
        description: "ID of the list to read tasks from.",
      }),
      completed: t.arg.boolean({
        validate: completedSchema,
        description:
          "If set, return only completed (true) or only open (false) tasks. Positions are not renumbered by the filter.",
      }),
    },
    resolve: (query, _root, args, ctx) => ctx.services.tasksService.listByTaskList(args, query),
  }),
);

builder.queryField("task", (t) =>
  t.prismaField({
    type: "Task",
    description: "A task by its ID.",
    args: {
      id: t.arg.id({ required: true, validate: idSchema, description: "ID of the task." }),
    },
    resolve: (query, _root, args, ctx) => ctx.services.tasksService.getById(args.id, query),
  }),
);
