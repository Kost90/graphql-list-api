# Tasks List API

A GraphQL API for managing a tasks list, built with **GraphQL Yoga**, **Pothos** (code-first schema builder), **Prisma** and **PostgreSQL**.

## Tech stack

| Area           | Tool                                                      |
| -------------- | --------------------------------------------------------- |
| Runtime        | Node.js ≥ 24, TypeScript (ESM)                            |
| GraphQL server | [GraphQL Yoga](https://the-guild.dev/graphql/yoga-server) |
| Schema builder | [Pothos](https://pothos-graphql.dev/)                     |
| ORM            | [Prisma 7](https://www.prisma.io/) + `@prisma/adapter-pg` |
| Database       | PostgreSQL 18 (via Docker Compose)                        |
| Lint / format  | [Biome](https://biomejs.dev/)                             |
| Dev runner     | [tsx](https://tsx.is/)                                    |
| Tests          | [Vitest](https://vitest.dev/) + `vitest-mock-extended`    |

## Prerequisites

- Node.js **24 or newer**. With nvm, `nvm install` picks up the version from `.nvmrc`; any Node ≥ 24 works.
- npm
- Docker + Docker Compose (for the local database)

## Getting started

```bash
# 1. Switch to the repo folder
cd tasks-list-api

# 2. Make sure Node is 24 or newer (skip if `node -v` already shows v24+)
nvm install   # with nvm: reads .nvmrc, installs Node 24 if missing and switches to it
nvm use

# 3. Install dependencies
npm install

# 4. Create your local env file and adjust values if needed
cp .env.example .env

# 5. Start PostgreSQL
npm run docker:up

# 6. Apply the existing migrations and generate the Prisma client
npm run db:deploy
npm run prisma:generate

# 7. Start the dev server (watch mode)
npm run dev
```

The GraphiQL IDE is then at <http://localhost:4000/graphql>. `db:deploy` only applies the committed migrations, without prompts or a shadow database; `db:migrate` is for creating new migrations after a schema change. The Prisma client lives in `src/generated/` and is git-ignored, so `prisma:generate` is needed after a fresh clone.

## Scripts

| Script                     | Description                                                    |
| -------------------------- | -------------------------------------------------------------- |
| `npm run dev`              | Start the server in watch mode with `tsx`, loading `.env`      |
| `npm run build`            | Generate the Prisma client and compile TS to `dist/`           |
| `npm start`                | Run the compiled server from `dist/` (production)              |
| `npm run typecheck`        | Type-check the project without emitting files                  |
| `npm run format`           | Format files with Biome                                        |
| `npm run check`            | Check lint, formatting and import order with Biome (read-only) |
| `npm run lint:fix`         | Lint, format and organize imports with Biome (writes fixes)    |
| `npm run prisma:generate`  | Generate the Prisma client into `src/generated/prisma`         |
| `npm run db:migrate`       | Create and apply a new migration after a schema change         |
| `npm run db:deploy`        | Apply pending migrations (first setup, production, CI)         |
| `npm run db:studio`        | Open Prisma Studio                                             |
| `npm run docker:up`        | Start the PostgreSQL container                                 |
| `npm run docker:down`      | Stop the PostgreSQL container                                  |
| `npm test`                 | Run all tests (unit + integration)                             |
| `npm run test:unit`        | Run unit tests only (no database needed)                       |
| `npm run test:integration` | Run integration tests against the test database                |
| `npm run test:watch`       | Run Vitest in watch mode                                       |

> In production, environment variables are expected to be provided by the host (`npm start` does not read `.env`).

## Environment variables

| Variable            | Description                                                         | Example                                                                       |
| ------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `NODE_ENV`          | Runtime environment                                                 | `development`                                                                 |
| `PORT`              | HTTP port of the GraphQL server                                     | `4000`                                                                        |
| `POSTGRES_USER`     | Database user (Docker Compose)                                      | `postgres`                                                                    |
| `POSTGRES_PASSWORD` | Database password (Docker Compose)                                  | `postgres`                                                                    |
| `POSTGRES_DB`       | Database name (Docker Compose)                                      | `tasks_list`                                                                  |
| `POSTGRES_PORT`     | Host port mapped to PostgreSQL                                      | `5432`                                                                        |
| `DATABASE_URL`      | Prisma connection string                                            | `postgresql://postgres:postgres@localhost:5432/tasks_list?schema=public`      |
| `TEST_DATABASE_URL` | Database for integration tests (optional, name must end in `_test`) | `postgresql://postgres:postgres@localhost:5432/tasks_list_test?schema=public` |

## Project structure

```text
.
├── prisma/
│   ├── schema.prisma      # Prisma data model
│   └── migrations/        # Generated SQL migrations
├── src/
│   ├── schema/            # Pothos builder and GraphQL types
│   ├── services/          # Business logic / data access
│   └── generated/         # Generated Prisma client (git-ignored)
├── test/
│   ├── unit/              # Unit tests (mocked Prisma, no database)
│   ├── integration/       # Integration tests (real Yoga + PostgreSQL)
│   ├── helpers/           # Seeding, assertions, GraphQL client, Prisma mock
│   ├── setup/             # Per-file setup (clean tables before each test)
│   └── global-setup.ts    # Creates and migrates the test database
├── vitest.config.ts       # Vitest projects: unit and integration
├── prisma.config.ts       # Prisma CLI configuration
├── docker-compose.yml     # Local PostgreSQL
├── biome.json             # Biome lint/format config
└── tsconfig.json
```

## Decisions

### Pothos with the Prisma plugin

GraphQL types are defined with `builder.prismaObject`, so they are built on the Prisma models:

- field types come from the Prisma model, so there are no hand-written shapes to keep in sync;
- the relation is exposed in both directions: `Task.taskList` (`t.relation`), and `TaskList.tasks` (`t.relatedConnection`, a paginated connection ordered by `position`, with the same `completed` filter and page limits as the `tasks` query) plus `TaskList.taskCount` (`t.relationCount`);
- these fields are resolved from the parent query: the plugin reads the GraphQL selection and adds `include` / `_count` to it. Resolvers receive this as `query` and spread it into the Prisma call, so `taskLists { tasks { … } }` loads the tasks of all lists together with the lists instead of one query per list, and no hand-written DataLoader is needed. An integration test (`tasklists.tasks.test.ts`) checks that no per-list query is made;
- `t.prismaConnection` gives cursor pagination on top of Prisma's `cursor`.

The alternative is `builder.objectRef<Task>("Task").implement({ ... })` with a plain TypeScript type. It decouples the API from the database, but then every relation needs its own resolver plus a DataLoader against N+1, and connections are built by hand. Here the API is close to the data model, so `prismaObject` is the simpler choice. In an app where the API and the storage diverge, `objectRef` with service-level types would be worth it.

### Pagination

`tasks` is a Relay connection (`first`/`after`, `last`/`before`), ordered by `position`. The cursor is the task `id`. The default page size is 20 and the maximum is 50 (`maxConnectionSize`): a larger `first` is clamped to 50, not rejected.

**Why a cursor and not an offset.** With `OFFSET n` the database still reads the first `n` rows and discards them, and the page boundary is a row number, so it shifts when rows before it change. A cursor points at a task: Prisma looks up that task's `position` and continues after it, using the `(taskListId, position)` index. For lists of to-do size the speed difference is small; the main gain is that the page boundary is tied to a task, not to a row number.

**What a client sees if the list changes between pages.** Pages are not a snapshot. Let X be the last task of the previous page (the `after` cursor):

- **Task added**: it is appended at the end and appears on a later page. Nothing is skipped or repeated.
- **Task deleted before X**: X and the tasks after it move up by one, and the next page still starts right after X. Nothing is skipped.
- **Task deleted after X**: it is simply not returned.
- **Task moved across X**: moved from an already read page to after X, it is seen twice; moved from after X to before X, it is never seen.
- **X itself moved**: the next page continues from X's new place, so a range of tasks can be skipped or repeated.
- **X itself deleted**: Prisma looks up the position of the cursor task, finds nothing, and the next page is empty with `hasNextPage: false`. The client sees the end of the list although tasks after X remain. A client that deletes a task it has paged past should reload from the first page (or continue from an earlier cursor). A fix is listed under [With more time](#with-more-time).

With an offset, any change _before_ the boundary shifts the page: a delete or a move out of the already read part skips a task, and a move into it repeats one. With a cursor, only changes that involve X or cross it matter. The one advantage of an offset, jumping straight to page N, is not something a to-do client needs.

Every task returns its `position`, so a client that needs a consistent view can detect a change and reload from the first page.

The same rules, cursor and limits apply to the nested `TaskList.tasks` connection.

### Ordering

Every task has an integer `position`, and in each list positions are exactly `0..n-1` (dense). The unique constraint on `(taskListId, position)` guarantees that every task has exactly one place in its list, and reads use `ORDER BY position`, so a list returns the same order until something changes.

- **add**: `position = number of tasks in the list`, so new tasks go to the end.
- **delete**: the tasks after the deleted one move up by one.
- **move**: one `updateMany` shifts the tasks between the old and the new place, then the task gets its new position. The unique constraint is `DEFERRABLE` (migration `20261213160919_task_position_deferrable_unique`) and is set to `DEFERRED` inside the move, so it is checked at commit, not after each row.

**Why dense integers.** `position` is the index itself, so checking a target position and appending a task are trivial, and reading is a plain `ORDER BY`. The cost is that move and delete update O(n) rows, but in a single `UPDATE`, which is fine for to-do lists. Alternatives considered:

- fractional indexing / LexoRank: one row per move, but the keys grow and need rebalancing, and `position` is no longer an index;
- a linked list (`prevId`): cheap moves, but reading in order needs a recursive query.

**Two moves on the same list at once.** Add, move and delete run in a `Serializable` transaction. When two of them overlap, PostgreSQL commits one and aborts the other with a serialization failure (`40001`) or a deadlock (`40P01`). Prisma reports this as `P2034`, or, inside an interactive transaction with the pg driver adapter, as a raw `DriverAdapterError` with `kind: "TransactionWriteConflict"`; `mapPrismaError` turns both into `CONFLICT` ("was modified concurrently, please retry"). The losing transaction is rolled back completely, so the order is never left half-changed. The server does not retry; the client does. This is covered by integration tests that run moves and adds on one list in parallel.

### Deleting a list

`deleteTaskList` deletes the list and all its tasks (`onDelete: Cascade`, done by PostgreSQL in the same statement) and returns the ID of the deleted list. An unknown ID gives `NOT_FOUND`. A task cannot exist without a list (`taskListId` is required), and the alternatives (refusing to delete a non-empty list, or moving its tasks to another list) need extra API that the assignment does not ask for.

### Input validation

Every mutation takes a single `input` argument of an input type, and every input type has exactly one Zod schema in `src/schema/validations.ts`, attached on the type itself:

```ts
const AddTaskInput = builder.inputType("AddTaskInput", {
  validate: addTaskInputSchema, 
  fields: (t) => ({ ... }),     
});
```

- **One place per input.** Field rules (`idSchema`, `titleSchema`, `positionSchema`) and cross-field rules (`updateTask` needs `title` or `completed`) live in one schema, so the whole contract of an input can be read and unit-tested in one place.
- **On the type, not on the argument.** `@pothos/plugin-validation` runs a type-level schema wherever the type is used, so a new mutation that reuses an input type cannot skip validation.
- **`z.strictObject`.** The plugin passes the schema's output to the resolver, and `z.object` silently drops unknown keys. A field added to the GraphQL input but forgotten in the schema would just disappear; with `strictObject` the request fails with `unrecognized_keys`.
- **Transforms reach the resolver**, so titles are already trimmed when they get to the service.
- **Services take the schema types** (`z.output<...>`, e.g. `AddTaskInput`) instead of hand-written ones.

Exception: query arguments without an input type (`task(id)`, `tasks(taskListId)`) keep `validate: idSchema` on the argument. An object schema on the whole `tasks` field would strip the connection arguments (`first`, `after`, ...).

Limitation: `validate` on an input type does not change the TypeScript type of `args.input`, so removing it still type-checks. The integration test `validation.test.ts` has one invalid-input row per operation, so a missing `validate` fails it.

A failed validation (`addTask` with a bad list ID and an empty title, shortened):

```json
{
  "message": "Invalid input",
  "extensions": {
    "code": "BAD_USER_INPUT",
    "statusCode": 400,
    "issues": [
      { "path": ["input", "taskListId"], "code": "invalid_format", "message": "Invalid UUID" },
      {
        "path": ["input", "title"],
        "code": "too_small",
        "message": "Too small: expected string to have >=1 characters"
      }
    ]
  }
}
```

### Error handling

- `AppError` (in `src/errors.ts`) extends `GraphQLError` and puts a machine-readable `code` (`NOT_FOUND`, `BAD_USER_INPUT`, `CONFLICT`, `INTERNAL_SERVER_ERROR`) into `extensions`, next to the human-readable `message`. Subclasses: `NotFoundError`, `BadUserInputError`, `ConflictError`.
- Zod validation failures (via `@pothos/plugin-validation`) become `BAD_USER_INPUT` with `extensions.issues: [{ path, code, message }]`. `toInputIssues` keeps only these three fields of each Zod issue, so internals like `pattern` or `origin` never reach the client. Checks that need the database (`position` out of range in `moveTask`, `P2003`) also return `BAD_USER_INPUT`, but without `issues`.
- Services catch Prisma errors and map them with `mapPrismaError`: `P2025` → `NOT_FOUND`, `P2002` / `P2034` → `CONFLICT`, `P2003` → `BAD_USER_INPUT`. A `DriverAdapterError` with `kind: "TransactionWriteConflict"` (how the pg adapter can report a serialization failure inside an interactive transaction) also becomes `CONFLICT`. Any other error is passed on unchanged.
- An unknown ID fails with `NOT_FOUND` in every operation that takes one, including `tasks(taskListId)`: an unknown list is an error, not an empty page. To keep the common case at one query, `tasks` looks the list up only when the page comes back empty.
- Yoga's `maskError` lets `AppError` through and masks every other error as "Unexpected error." (and logs it on the server), so Prisma errors never reach the client.
- Thrown exceptions were chosen over typed results (e.g. Neverthrow): GraphQL already has a standard error channel, and resolvers stay simple.

Example (`task` with an unknown ID, shortened):

```json
{
  "errors": [
    {
      "message": "Task with id \"5f0c…\" was not found",
      "path": ["task"],
      "extensions": { "entity": "Task", "id": "5f0c…", "code": "NOT_FOUND", "statusCode": 404 }
    }
  ]
}
```

### Bonus points

Two were chosen:

1. **No N+1 when resolving tasks within task lists**: done by `@pothos/plugin-prisma` instead of a DataLoader.
2. **Linting and formatting with Biome, enforced by a git hook**: `biome.json` holds the config, and `lefthook.yml` runs `biome check --write` on staged files before every commit (`npm install` installs the hook through the `prepare` script). `npm run check` runs the same checks read-only.

### What I chose to test

See [What is tested and why](#what-is-tested-and-why) below.

## Testing

### Running the tests

```bash
npm run docker:up          # integration tests need PostgreSQL
npm test                   # unit + integration
npm run test:unit          # unit tests only, no database
npm run test:integration   # integration tests only
```

Integration tests never touch the development database. They use a separate database, `tasks_list_test` by default (override it with `TEST_DATABASE_URL`). Before the run, `test/global-setup.ts`:

1. refuses to start if the database name does not end with `_test`, because the tests delete all rows;
2. creates the database if it does not exist yet;
3. applies the migrations with `prisma migrate deploy`.

Before each test, all tables are truncated, so every test seeds exactly the data it needs. Integration test files run one at a time because they share one database.

The helpers live in `test/helpers/`:

| Helper                         | Purpose                                                                                  |
| ------------------------------ | ---------------------------------------------------------------------------------------- |
| `seedTaskList(titles)`         | Create a list with tasks at positions `0..n-1`, in the given order                       |
| `createTaskList(title?)`       | Create an empty list                                                                     |
| `listTitles(taskListId)`       | Titles of a list ordered by position, e.g. `["B", "A", "C"]`                             |
| `expectDensePositions(listId)` | Assert positions are exactly `0..n-1`: no gaps and no duplicates                         |
| `executeOperation({ query })`  | Run a GraphQL operation through the real Yoga instance (validation, error masking)       |
| `outcome(result)`              | `"ok"`, or the `extensions.code` of the first error; for results not known in advance    |
| `createPrismaMock()`           | Deep mock of `PrismaClient` for unit tests; `$transaction` runs its callback on the mock |
| `makeTask()`, `makeTaskList()` | Full rows for mocked Prisma calls; pass only the fields the test cares about             |
| `prismaError(code)`            | A `PrismaClientKnownRequestError` with the given code (`P2025`, `P2034`, ...)            |

### What is tested and why

**Why two levels.** The correctness of ordering lives in SQL: the `updateMany` shifts, the deferred unique constraint and the `Serializable` transactions. A mocked Prisma client can only confirm _which calls were made_, not that the list ends up in the right order. So unit tests cover branching logic, and integration tests send real GraphQL requests through Yoga, Pothos and Zod to PostgreSQL, then check both the response and the rows in the database.

**Integration tests** (`test/integration/`). Each test checks the response _and_ the database (`listTitles`, `expectDensePositions`):

- **`moveTask`** (the required part): down and up within a list (the two shift branches), into another list (both lists must stay `0..n-1`), an unknown task → `NOT_FOUND`, and two moves on one list at the same time.
- **Concurrency.** Requests run in parallel, so the final order is not fixed, and the tests check invariants instead: every request ends `ok` or `CONFLICT` (never a 500), at least one succeeds, positions stay dense, and no task is lost or duplicated. This test found a real bug: with the pg driver adapter a serialization failure arrived as a `DriverAdapterError`, not as `P2034`, and clients got `INTERNAL_SERVER_ERROR`. The unit test had missed it because the mock threw an ideal `P2034`.
- **`addTask`**: appends to the end, also after a delete from the middle (the new position is `count(tasks)`, which is right only if delete closed the gap); an unknown list → `NOT_FOUND` and nothing is created; parallel adds keep positions dense.
- **`deleteTask` / `deleteTaskList`**: the gap is closed; the cascade (done by PostgreSQL, not by the service) removes only the list's own tasks; unknown IDs → `NOT_FOUND` with no changes.
- **Pagination** (`tasks`): following `endCursor` returns every task once and in order; a delete before the cursor task does not shift the next page; a deleted cursor task gives an empty last page (the behaviour described under [Pagination](#pagination), pinned by a test); an unknown list → `NOT_FOUND`, an empty list → an empty page.
- **`TaskList.tasks`**: each list gets only its own tasks, ordered by `position` and limited by `first`; the `completed` filter; the new order after `moveTask`; and an N+1 guard that spies on the Prisma client and checks that one `taskList.findMany` loads everything, with no per-list `task.findMany` or fallback `findUniqueOrThrow`.
- **Validation through the API**: one invalid input per operation returns `BAD_USER_INPUT` with `issues` that carry only `path`, `code` and `message`; all invalid fields are reported at once; an invalid request writes nothing; `first: -1` is rejected and `first: 1000` is clamped to 50.

**Unit tests** (`test/unit/`, mocked Prisma) cover logic that does not depend on SQL and is cheap to test in isolation:

- the Zod input schemas (for example, a negative `position` or a non-UUID `id`);
- `mapPrismaError`: `P2025` → `NOT_FOUND`, `P2002`/`P2034` → `CONFLICT`, `P2003` → `BAD_USER_INPUT`, unknown errors returned unchanged so Yoga masks them;
- the early branches of `move` (task not found, target list not found, position out of range, same position), using a mocked Prisma client;
- `update` (`null` fields are left out, `completed: false` is kept) and `delete` (`NOT_FOUND`, `CONFLICT`, closing the gap);
- `listByTaskList` looks the list up only for an empty page.

**Not tested on purpose:** simple CRUD that only passes data to Prisma (`createTaskList`), and the generated Prisma/Pothos code.

> Note: `vitest.config.ts` removes Vite's `development` resolve condition. `graphql@17` ships a separate build under that condition, so without this change `src/` and `graphql-yoga` would load two copies of `GraphQLError`. Every `AppError` would then be masked as `INTERNAL_SERVER_ERROR`, but only in tests.

## With more time

- **Lock the list instead of failing.** At the start of add, move and delete, lock the list row (`SELECT … FROM "TaskList" WHERE id = $1 FOR UPDATE`). For a move between lists, lock both lists in a fixed order (for example by ID), so two opposite moves cannot deadlock. Concurrent writes to one list would then wait for each other instead of one of them failing with `CONFLICT`.
- **Retry on the server.** Retry a transaction that failed with a serialization error (`P2034` or the adapter's `TransactionWriteConflict`) a few times (for example 3, with a short random delay) before returning `CONFLICT`, so clients rarely see it.
- **A cursor that survives deletion.** Put both the cursor task's `id` and its `position` into the cursor. If the task still exists, continue after its current position, as now. If it was deleted, the tasks after it have moved up into its place, so continue with `position >= p`. Changing only the cursor to `position > p` is not enough: positions are dense, so a delete before the cursor would then skip a task, as with an offset.
- **More `moveTask` integration cases**: an out-of-range position (order unchanged), an unknown target list, a move to the end of another list and into an empty list.
- **Response caching with Redis and tags** for the read queries (`taskLists`, `tasks`, `task`), to cut the number of database reads. Each cached response is tagged with the lists and tasks it contains, and a mutation invalidates the tags of what it changes. The care point: `moveTask` and `deleteTask` also change the positions of _other_ tasks, so they must invalidate the tag of the whole list (both lists for a move between lists), not only the moved task. A possible tool is `@graphql-yoga/plugin-response-cache` with a Redis store, plus list-level invalidation on top.

## AI usage

**Tool:** Claude Code only (an agent in the terminal/IDE), always in plan mode: the agent first wrote a plan, I read and approved or corrected it, and only then it made changes. No autocomplete tools.

**How I used it.** I had little experience building GraphQL APIs, so I used the agent mainly for research and explanations (GraphQL Yoga, Pothos and its Prisma plugin, Prisma 7 with the pg adapter, cursor pagination), for project setup, and for writing this README under my direction. The design decisions and the core logic are mine.

| Part                                                                                                                   | Who wrote it                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Data model and relations (`prisma/schema.prisma`), business logic (`src/services/`)                                    | Mostly by hand                                                                                                                                     |
| GraphQL schema with Pothos (`src/schema/`), Zod schemas (`src/schema/validations.ts`), error mapping (`src/errors.ts`) | Mostly by hand, after research with the agent                                                                                                      |
| Configs: TypeScript, Vitest projects, Biome, lefthook, Docker Compose, Prisma config                                   | Mostly AI                                                                                                                                          |
| Test infrastructure (`test/global-setup.ts`, `test/helpers/`, `test/setup/`)                                           | Mostly AI                                                                                                                                          |
| Tests                                                                                                                  | Mix: I wrote the first tests and validations myself, then asked the agent to write the rest following my examples                                  |
| README                                                                                                                 | Mix: I decided what goes into each section and told the agent what to write; the agent wrote the text, I checked it against the code and edited it |

**How I checked the AI-generated parts.**

- Every change started as a plan in plan mode, which I reviewed before anything was written, and corrected where I had a different view. I proposed the project structure and chose classes for the services; in tests I set conventions such as keeping GraphQL queries in constants, and the agent followed them. Some proposals I rejected (for example, a temporary debugging file).
- I read the diffs and asked the agent to explain the parts I did not understand before keeping them.
- After changes I had the agent start a separate review subagent and went through its findings (for example, a missing test for the "move up" branch, which I then wrote).
- `npm run typecheck`, `npm run check` and `npm test` after every change.
- The integration tests are the main check of the AI-written tests' value: the concurrency test found a real bug that the mocked unit tests had missed (a pg adapter error that reached clients as `INTERNAL_SERVER_ERROR` instead of `CONFLICT`). The agent diagnosed it; I wrote the fix in `mapPrismaError`.

**Agent instructions:** [CLAUDE.md](CLAUDE.md) (kept in the repo). It sets the agent's role (a pair-programming assistant that explains and reviews, and does not write `src/services/` or `src/schema/` unless asked), pins the stack versions, and lists the rules: no `any` or type casts, errors as `AppError` with a code, ask before running migrations, never commit.
