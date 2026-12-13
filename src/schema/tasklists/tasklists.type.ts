import { builder } from "../builder.js";

builder.prismaObject("TaskList", {
  name: "TaskList",
  description: "A named list of tasks. Tasks inside a list are ordered by their `position`.",
  fields: (t) => ({
    id: t.exposeID("id", { description: "Unique identifier of the list." }),
    title: t.exposeString("title", { description: "Title of the list (1–200 characters)." }),
    taskCount: t.relationCount("tasks", { description: "Number of tasks in the list." }),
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
