import { builder } from "./builder.js";
// These are side-effect imports. Every module that registers types must be imported here before toSchema(), or its types silently won't appear in the schema.
import "./health/health.js";
import "./tasklists/tasklists.type.js";
import "./tasklists/tasklists.queries.js";
import "./tasks/tasks.type.js";
import "./tasks/tasks.queries.js";
import "./tasklists/tasklists.mutations.js";
import "./tasks/tasks.mutations.js";

export const schema = builder.toSchema();
