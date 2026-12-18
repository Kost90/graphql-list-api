import { builder, connectionComplexity } from "../builder.js";

builder.queryField("taskLists", (t) =>
  t.prismaConnection({
    type: "TaskList",
    cursor: "id",
    complexity: connectionComplexity,
    description: "All task lists, oldest first with tasks.",
    resolve: (query, _root, _args, ctx) => ctx.services.taskListsService.getTaskLists(query),
  }),
);
