import { builder, connectionComplexity, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "../builder.js";

builder.prismaObject("TaskList", {
  name: "TaskList",
  description: "A named list of tasks. Tasks inside a list are ordered by their `position`.",
  fields: (t) => ({
    id: t.exposeID("id", { description: "Unique identifier of the list." }),
    title: t.exposeString("title", { description: "Title of the list (1–200 characters)." }),
    taskCount: t.relationCount("tasks", { description: "Number of tasks in the list." }),
    tasks: t.relatedConnection("tasks", {
      cursor: "id",
      defaultSize: DEFAULT_PAGE_SIZE,
      maxSize: MAX_PAGE_SIZE,
      complexity: connectionComplexity,
      description:
        "Tasks of the list ordered by position, cursor-paginated (default 20, max 50). Can be filtered by completion status.",
      args: {
        completed: t.arg.boolean({
          description: "If set, return only completed (true) or only open (false) tasks.",
        }),
      },
      query: (args) => ({
        where: { completed: args.completed ?? undefined },
        orderBy: { position: "asc" },
      }),
    }),
    createdAt: t.expose("createdAt", {
      type: "DateTime",
      description: "When the list was created.",
    }),
    updatedAt: t.expose("updatedAt", {
      type: "DateTime",
      description: "When the list was last updated.",
    }),
  }),
});
