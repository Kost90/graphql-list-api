import { builder } from "../builder.js";

builder.queryField("taskLists", (t) =>
  t.prismaField({
    type: ["TaskList"],
    description: "All task lists, oldest first. Use `tasks` to read the tasks of a list.",
    resolve: (query, _root, _args, ctx) => ctx.services.taskListsService.getTaskLists(query),
  }),
);
