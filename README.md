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

`taskLists`, `tasks` and the nested `TaskList.tasks` are Relay connections (`first`/`after`, `last`/`before`). The cursor is the row `id`. The default page size is 20 and the maximum is 50 (`DEFAULT_PAGE_SIZE` and `MAX_PAGE_SIZE` in `src/schema/builder.ts`): a larger `first` is clamped to 50, not rejected.

- `taskLists` is ordered by `createdAt`, then `id`. The `id` makes the order total: lists created in one statement share `createdAt`, and without a tie-breaker a cursor could skip or repeat them.
- `tasks` and `TaskList.tasks` are ordered by `position`.

`taskLists` used to return every list in one response, which lets a single request read the whole table. It is now paginated like `tasks`. This changes the schema: `taskLists { id }` becomes `taskLists(first: 20) { edges { node { id } } pageInfo { hasNextPage endCursor } }`.

The rest of this section is about tasks, where the order can change between pages.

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

### Query limits

A page size bounds one connection, not a whole query. In GraphQL the client chooses the shape of the query, and the schema has a cycle (`TaskList.tasks` → `Task.taskList` → `TaskList.tasks` → …). Without limits one request could nest connections (50 lists × 50 tasks × 50 tasks × …) or repeat a field under many aliases, and the cost of a request would be set by the caller.

`@pothos/plugin-complexity` measures every operation before any resolver runs and rejects it with `BAD_USER_INPUT` (`Query exceeds maximum complexity / depth / breadth`). The limits are set in `src/schema/builder.ts`:

- **complexity ≤ 6000.** Each field costs 1. A connection multiplies the cost of its selection by the rows it can return: `first` (or `last`), 20 by default, at most 50 (`connectionComplexity`). `edges` has multiplier 1, so rows are not counted twice. 20 lists × 20 tasks cost 2 501 with four task fields and 5 021 with every field and `pageInfo`; 50 × 50 with only `id` costs 7 701 and is rejected.
- **depth ≤ 8.** A connection adds two levels (`edges`, `node`). The deepest query without the cycle, `taskLists → edges → node → tasks → edges → node → field`, has depth 7, and 8 still allows `taskList { title }` of a task. One more round through the cycle needs 11.
- **breadth ≤ 50.** The total number of selected fields, aliases included, so a query cannot repeat `taskLists` under 60 aliases.

The plugin's default cost for a list is a fixed multiplier of 10 that ignores `first`. With it, a normal 20 × 20 query was rejected while a heavier 50 × 50 one passed, which is why `connectionComplexity` ties the multiplier to `first`.

The cycle stays in the schema: a relation in both directions is useful to clients, and the limits keep the cost bounded instead of a smaller schema. Rate limiting per client and persisted queries are not done (see [With more time](#with-more-time)).

### Ordering

Every task has an integer `position`, and in each list positions are exactly `0..n-1` (dense). The unique constraint on `(taskListId, position)` guarantees that every task has exactly one place in its list, and reads use `ORDER BY position`, so a list returns the same order until something changes.

- **add**: `position = number of tasks in the list`, so new tasks go to the end.
- **delete**: the tasks after the deleted one move up by one.
- **move**: one `updateMany` shifts the tasks between the old and the new place, then the task gets its new position. Between these two statements the task shares a position with a shifted task, so the unique constraint is `DEFERRABLE` (migration `20261213160919_task_position_deferrable_unique`), and the move runs `SET CONSTRAINTS ALL DEFERRED` to check it at commit instead. `ALL` rather than the constraint's name: Prisma generates the name from the model, so renaming a field would break moves at runtime only, where neither the type checker nor unit tests would notice. It is the only deferrable constraint in the schema.

#### Why dense integers, and when to change that

`position` is the index itself: checking a target position and appending are trivial, reading is a plain `ORDER BY`, and the API can say "move to index 3". The price is write amplification. A move rewrites every task between the old and the new place, and a delete rewrites every task after it. In PostgreSQL each rewritten row is a new row version (MVCC) with index updates and WAL, and the list stays locked meanwhile (see [Concurrent writes to one list](#concurrent-writes-to-one-list)). Deleting the first task of a list of 10 000 rewrites 9 999 rows.

|                            | Dense integers (chosen)     | Integers with gaps (1000, 2000, …)    | Fractional keys (LexoRank, `fractional-indexing`) | Linked list (`prevId`)       |
| -------------------------- | --------------------------- | ------------------------------------- | ------------------------------------------------- | ---------------------------- |
| Rows written by a move     | every task in between       | 1; the whole list when a gap runs out | 1; the whole list when keys must be rebalanced    | up to 3                      |
| Rows written by a delete   | every task after it         | 1                                     | 1                                                 | up to 2                      |
| `position` is the index    | yes                         | no                                    | no                                                | no                           |
| Reading in order           | `ORDER BY position`         | `ORDER BY position`                   | `ORDER BY key, id`                                | recursive query              |
| A cursor survives a delete | no, later positions shift   | yes                                   | yes                                               | yes                          |
| Main risk                  | O(n) writes on every change | renumbering is O(n), only rarer       | keys grow; equal keys from concurrent inserts     | a broken link hides the rest |

Notes on the alternatives:

- **Fractional keys** give each task a key between its neighbours, so a move writes one row. Floats run out of precision after about 50 inserts into the same gap, so string keys are the usual choice. They grow with repeated inserts in one place and occasionally need rebalancing, which is an O(n) write again. Two concurrent inserts into the same gap can get the same key, so the order needs `id` as a tie-breaker.
- **Gaps** are the simplest step away from dense integers: most moves take a free number between neighbours, and only a full gap triggers renumbering.
- **A linked list** has the cheapest writes, but reading a list in order needs a recursive query, and one wrong pointer loses the tail of the list.

**When to switch.** Dense integers are the right trade-off while lists stay to-do sized (tens to hundreds of tasks) and are edited by one person at a time. I would move to fractional string keys when lists reach thousands of tasks, when moves are frequent (drag and drop by many users), or when several clients edit one list in real time: then one-row writes and short locks matter more than an index-shaped `position`. The switch would also fix the deleted-cursor case under [Pagination](#pagination), because keys do not shift. The API would change with it, from an index to `moveTask(afterId)`. That is also more robust for a client whose view of the list is out of date: an index points into a list the client may no longer see, `afterId` points at a task.

### Concurrent writes to one list

Add, move and delete change the positions of other tasks, so two of them on the same list must not interleave. Each runs in a transaction that starts by locking the row of the list (`lockTaskLists` in `src/services/tasks/tasks.service.ts`):

```sql
SELECT id FROM "TaskList" WHERE id IN (...) ORDER BY id FOR UPDATE
```

- Writes to one list wait for each other, and all of them succeed. Writes to different lists do not block each other. `updateTask` (title, completed) does not touch positions and takes no lock.
- A move between lists locks both lists, in ID order, so opposite moves (A→B and B→A) wait for each other instead of deadlocking.
- The same query checks that the lists exist, and gives `NOT_FOUND` if not.
- The isolation level is `READ COMMITTED`, not `SERIALIZABLE`. Under `SERIALIZABLE` (and `REPEATABLE READ`) the snapshot is taken at the first statement, before the lock is granted, so a transaction that waited would count and shift stale positions. Under `READ COMMITTED` every statement after the lock sees what the previous holder committed.
- Which list to lock is known only from a read made before the lock. If the task was moved to another list in between, the transaction notices it when it reads the task again under the lock, and throws `RetryTransactionError`. A Task row is never locked before its list: every other transaction locks the list first, and the opposite order would deadlock with them.
- `withRetry` (`src/services/with-retry.ts`) then runs the whole transaction again. It retries after `RetryTransactionError`, a serialization failure or a deadlock (`P2034`, or the pg adapter's `TransactionWriteConflict`, which covers both `40001` and `40P01`): up to 3 runs, waiting a random time up to 20 ms and then up to 40 ms (exponential backoff with jitter). It always reruns the whole transaction, never one statement, because PostgreSQL aborts a transaction after an error. Only if every run fails does the client get `CONFLICT`.

**Why a lock and not `SERIALIZABLE`.** The first version ran these writes in `SERIALIZABLE` transactions and returned `CONFLICT` to the client when two of them overlapped. Serializable isolation is optimistic: transactions run in parallel, and PostgreSQL aborts one of two that turn out to overlap. That pays off when conflicts are rare. Here any two writes to one list touch the same rows, so a conflict is the normal case, and every client had to write its own retry for `CONFLICT`. Locking the parent row turns the conflict into a short wait on the server.

**Raw SQL.** The lock and `SET CONSTRAINTS` are the only raw SQL in the service, and they use Prisma's tagged templates (`` $queryRaw`…` `` with `Prisma.join`, `` $executeRaw`…` ``). Interpolated values become bind parameters, so a later edit cannot turn them into an SQL injection. The `…Unsafe` methods, which take a plain string, are not used anywhere in the project.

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
- Services catch Prisma errors and map them with `mapPrismaError`: `P2025` → `NOT_FOUND`, `P2002` → `CONFLICT`, `P2003` → `BAD_USER_INPUT`. Any other error is passed on unchanged.
- Serialization failures and deadlocks (`P2034`, or a `DriverAdapterError` with `kind: "TransactionWriteConflict"`, which is how the pg adapter reports them inside an interactive transaction) and the internal `RetryTransactionError` are first retried by `withRetry`. Only when every attempt fails do they reach `mapPrismaError` and become `CONFLICT` ("was modified concurrently, please retry"). See [Concurrent writes to one list](#concurrent-writes-to-one-list).
- Queries over the [query limits](#query-limits) fail with `BAD_USER_INPUT` before any resolver runs. The complexity plugin throws a `PothosValidationError`, and `mapPothosValidationError` gives it a code, as for invalid connection arguments.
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
3. applies the migrations with `prisma migrate deploy`. The Prisma CLI is started with `node` directly rather than through `npx`, which `execFileSync` cannot start on Windows.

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

**Why two levels.** The correctness of ordering lives in SQL: the `updateMany` shifts, the deferred unique constraint and the row locks. A mocked Prisma client can only confirm _which calls were made_, not that the list ends up in the right order. So unit tests cover branching logic, and integration tests send real GraphQL requests through Yoga, Pothos and Zod to PostgreSQL, then check both the response and the rows in the database.

**Integration tests** (`test/integration/`). Each test checks the response _and_ the database (`listTitles`, `expectDensePositions`):

- **`moveTask`** (the required part): down and up within a list (the two shift branches), into another list (both lists must stay `0..n-1`), and an unknown task → `NOT_FOUND`.
- **Concurrency.** Requests run in parallel, so the final order is not fixed, and the tests check invariants instead: **every** request succeeds (the list lock makes them wait, not fail), positions stay dense, and no task is lost or duplicated. Cases: 10 adds on one list; 10 rounds of two moves on one list; 8 opposite moves between two lists at once (no deadlock); and adds, moves and deletes on one list at once, where the only accepted error is `BAD_USER_INPUT` for a move whose target position a concurrent delete has just removed. In the first version, with `SERIALIZABLE` and no lock, this test found a real bug: with the pg driver adapter a serialization failure arrived as a `DriverAdapterError`, not as `P2034`, and clients got `INTERNAL_SERVER_ERROR`. The unit test had missed it because the mock threw an ideal `P2034`.
- **`addTask`**: appends to the end, also after a delete from the middle (the new position is `count(tasks)`, which is right only if delete closed the gap); an unknown list → `NOT_FOUND` and nothing is created.
- **`deleteTask` / `deleteTaskList`**: the gap is closed; the cascade (done by PostgreSQL, not by the service) removes only the list's own tasks; unknown IDs → `NOT_FOUND` with no changes.
- **Pagination** (`tasks`): following `endCursor` returns every task once and in order; a delete before the cursor task does not shift the next page; a deleted cursor task gives an empty last page (the behaviour described under [Pagination](#pagination), pinned by a test); an unknown list → `NOT_FOUND`, an empty list → an empty page.
- **Pagination** (`taskLists`): following `endCursor` returns every list once, including lists that share `createdAt` (created in one statement, so only the `id` tie-breaker orders them); 20 lists without `first`; at most 50 for any `first`; an empty page when there are no lists.
- **Query limits**: a normal query (20 lists × 20 tasks) passes; 50 × 50, a query that follows the `TaskList ↔ Task` cycle, and 60 aliases are rejected with `BAD_USER_INPUT`, and spies on the Prisma client check that no database query was made.
- **`TaskList.tasks`**: each list gets only its own tasks, ordered by `position` and limited by `first`; the `completed` filter; the new order after `moveTask`; and an N+1 guard that spies on the Prisma client and checks that one `taskList.findMany` loads everything, with no per-list `task.findMany` or fallback `findUniqueOrThrow`.
- **Validation through the API**: one invalid input per operation returns `BAD_USER_INPUT` with `issues` that carry only `path`, `code` and `message`; all invalid fields are reported at once; an invalid request writes nothing; `first: -1` is rejected and `first: 1000` is clamped to 50.

**Unit tests** (`test/unit/`, mocked Prisma) cover logic that does not depend on SQL and is cheap to test in isolation:

- the Zod input schemas (for example, a negative `position` or a non-UUID `id`);
- `mapPrismaError`: `P2025` → `NOT_FOUND`; `P2002`, `P2034`, `TransactionWriteConflict` and `RetryTransactionError` → `CONFLICT`; `P2003` → `BAD_USER_INPUT`; unknown errors returned unchanged so Yoga masks them;
- `isRetryableTransactionError` accepts only serialization failures, deadlocks and `RetryTransactionError`;
- `withRetry`: reruns only after a retryable error, stops after 3 runs and rethrows the last error, and waits at most 20 ms and then 40 ms (checked with fake timers);
- the early branches of `move` (task not found, target list not found, position out of range, same position), and a task moved to another list or deleted while the move waited for the lock, using a mocked Prisma client;
- `create` and `delete` lock the list and run in `READ COMMITTED`; `create` is rerun after a write conflict;
- `update` (`null` fields are left out, `completed: false` is kept) and `delete` (`NOT_FOUND`, `CONFLICT` only after every retry failed, closing the gap);
- `listByTaskList` looks the list up only for an empty page.

**Not tested on purpose:** simple CRUD that only passes data to Prisma (`createTaskList`), and the generated Prisma/Pothos code.

> Note: `vitest.config.ts` removes Vite's `development` resolve condition. `graphql@17` ships a separate build under that condition, so without this change `src/` and `graphql-yoga` would load two copies of `GraphQLError`. Every `AppError` would then be masked as `INTERNAL_SERVER_ERROR`, but only in tests.

## With more time

- **Rate limiting and persisted queries.** The query limits bound the cost of one request, not how many requests a client sends. A per-client rate limit (for example `@envelop/rate-limiter`) would cover that, and persisted queries would let a production API accept only the operations its own clients ship.
- **Fractional ordering keys** once lists outgrow the dense integers, as described under [When to switch](#why-dense-integers-and-when-to-change-that).
- **A cursor that survives deletion.** Put both the cursor task's `id` and its `position` into the cursor. If the task still exists, continue after its current position, as now. If it was deleted, the tasks after it have moved up into its place, so continue with `position >= p`. Changing only the cursor to `position > p` is not enough: positions are dense, so a delete before the cursor would then skip a task, as with an offset.
- **More `moveTask` integration cases**: an out-of-range position (order unchanged), an unknown target list, a move to the end of another list and into an empty list.
- **Response caching with Redis and tags** for the read queries (`taskLists`, `tasks`, `task`), to cut the number of database reads. Each cached response is tagged with the lists and tasks it contains, and a mutation invalidates the tags of what it changes. The care point: `moveTask` and `deleteTask` also change the positions of _other_ tasks, so they must invalidate the tag of the whole list (both lists for a move between lists), not only the moved task. A possible tool is `@graphql-yoga/plugin-response-cache` with a Redis store, plus list-level invalidation on top.

## Changes after review

The review of the first version pointed out four gaps. What changed:

1. **Query limits.** `taskLists` returned every list, and nothing limited depth or cost across the `TaskList ↔ Task` cycle. `taskLists` is now a paginated connection, and the complexity plugin limits complexity (tied to `first`), depth and breadth. See [Pagination](#pagination) and [Query limits](#query-limits).
2. **Conflicts.** Overlapping writes to one list failed with `CONFLICT`, and the client had to retry. They now lock the list row (`SELECT … FOR UPDATE`, lists in ID order) in `READ COMMITTED` and wait for each other, with a server-side retry with backoff for the rare remaining failures. The concurrency tests now require every request to succeed. See [Concurrent writes to one list](#concurrent-writes-to-one-list).
3. **Ordering trade-offs.** Dense integers are kept, now with a comparison against gaps, fractional keys and a linked list, the real cost of O(n) rewrites, and when to switch. See [Why dense integers](#why-dense-integers-and-when-to-change-that).
4. **Raw SQL.** `$executeRawUnsafe` with the constraint's generated name became `` $executeRaw`SET CONSTRAINTS ALL DEFERRED` ``; all raw SQL now uses tagged templates. See [Ordering](#ordering) and the Raw SQL note under [Concurrent writes](#concurrent-writes-to-one-list).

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
