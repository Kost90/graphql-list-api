import { builder } from "../builder.js";

builder.prismaObject("Task", {
  name: "Task",
  description:
    "A single to-do item. Each task belongs to exactly one list and has a unique position in it.",
  fields: (t) => ({
    id: t.exposeID("id", { description: "Unique identifier of the task." }),
    title: t.exposeString("title", { description: "Title of the task (1–200 characters)." }),
    completed: t.exposeBoolean("completed", { description: "Whether the task is done." }),
    position: t.exposeInt("position", {
      description:
        "0-based index of the task in its list. Positions in a list are always 0..n-1, with no gaps or duplicates.",
    }),
    taskListId: t.exposeID("taskListId", { description: "ID of the list the task belongs to." }),
    taskList: t.relation("taskList", { description: "The list the task belongs to." }),
    createdAt: t.expose("createdAt", {
      type: "DateTime",
      description: "When the task was created.",
    }),
    updatedAt: t.expose("updatedAt", {
      type: "DateTime",
      description: "When the task was last updated.",
    }),
  }),
});
