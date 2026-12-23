# Architecture and design decisions

How the API works inside, and why it is built this way. For an overview and setup, see the [README](../README.md); for the tests, see [testing.md](testing.md).

- [Schema: Pothos with the Prisma plugin](#schema-pothos-with-the-prisma-plugin)
- [Pagination](#pagination)
- [Query limits](#query-limits)
- [Task ordering](#task-ordering)
- [Concurrent writes](#concurrent-writes)
- [Deleting a list](#deleting-a-list)
- [Input validation](#input-validation)
- [Error handling](#error-handling)
- [Future improvements](#future-improvements)

## Schema: Pothos with the Prisma plugin

GraphQL types are defined with `builder.prismaObject`, so they are built on the Prisma models:

- Field types come from the Prisma model, so there are no hand-written shapes to keep in sync.
- The relation is exposed in both directions: `Task.taskList` (`t.relation`), and `TaskList.tasks` (`t.relatedConnection`, a paginated connection ordered by `position`) plus `TaskList.taskCount` (`t.relationCount`).
- Relations are resolved from the parent query. The plugin reads the GraphQL selection and adds `include` / `_count` to it; resolvers receive this as `query` and spread it into the Prisma call. `taskLists { tasks { … } }` therefore loads the tasks of all lists together with the lists instead of one query per list, without a hand-written DataLoader. An integration test (`tasklists.tasks.test.ts`) checks this.
- `t.prismaConnection` gives cursor pagination on top of Prisma's `cursor`.

The alternative is `builder.objectRef<Task>("Task").implement({ ... })` with a plain TypeScript type. It decouples the API from the database, but every relation then needs its own resolver plus a DataLoader against N+1, and connections are built by hand. Here the API is close to the data model, so `prismaObject` is the simpler choice. If the two diverged, `objectRef` with service-level types would be worth its cost.

## Pagination

`taskLists`, `tasks` and the nested `TaskList.tasks` are Relay connections (`first`/`after`, `last`/`before`). The default page size is 20 and the maximum is 50 (`DEFAULT_PAGE_SIZE` and `MAX_PAGE_SIZE` in `src/schema/builder.ts`). A larger `first` is clamped to 50, not rejected.

- `taskLists` is ordered by `createdAt`, then `id`. The `id` makes the order total: lists created in one statement share `createdAt`, and without a tie-breaker a cursor could skip or repeat them.
- `tasks` and `TaskList.tasks` are ordered by `position`.

### Why a cursor and not an offset

With `OFFSET n` the page boundary is a row number, so it shifts when rows before it change: a delete in the already read part skips a task, and a move into it repeats one. The database also reads the first `n` rows only to discard them.

A cursor points at a task. Prisma looks up that task's `position` and continues after it, using the `(taskListId, position)` index. For lists of to-do size the speed difference is small; the main gain is the stable page boundary. The one advantage of an offset, jumping straight to page N, is not something a to-do client needs.

### What a client sees if the list changes between pages

Pages are not a snapshot. Let X be the last task of the previous page (the `after` cursor):

| Change between pages  | Effect on the next page                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------ |
| Task added            | It is appended at the end and appears on a later page. Nothing is skipped or repeated.                 |
| Task before X deleted | The next page still starts right after X. Nothing is skipped.                                          |
| Task after X deleted  | It is not returned.                                                                                    |
| Task moved across X   | Moved from a read page to after X, it is seen twice; moved from after X to before X, it is never seen. |
| X itself moved        | The next page continues from X's new place, so a range of tasks can be skipped or repeated.            |
| X itself deleted      | The next page is empty with `hasNextPage: false`, although tasks after X remain.                       |

In the last case the client should reload from the first page or continue from an earlier cursor; [Future improvements](#future-improvements) describes a fix. Every task returns its `position`, so a client that needs a consistent view can detect a change and reload.

## Query limits

A page size bounds one connection, not a whole query. In GraphQL the client chooses the shape of the query, and the schema has a cycle (`TaskList.tasks` → `Task.taskList` → `TaskList.tasks` → …). Without limits, one request could nest connections (50 lists × 50 tasks × 50 tasks × …) or repeat a field under many aliases.

`@pothos/plugin-complexity` measures every operation before any resolver runs and rejects it with `BAD_USER_INPUT`. The limits are set in `src/schema/builder.ts`:

- **Complexity ≤ 6000.** Each field costs 1. A connection multiplies the cost of its selection by the rows it can return: `first` (or `last`), 20 by default, at most 50 (`connectionComplexity`). 20 lists × 20 tasks cost 2 501 with four task fields and 5 021 with every field and `pageInfo`; 50 × 50 with only `id` costs 7 701 and is rejected.
- **Depth ≤ 8.** A connection adds two levels (`edges`, `node`). The deepest query without the cycle, `taskLists → edges → node → tasks → edges → node → field`, has depth 7, and 8 still allows `taskList { title }` of a task. One more round through the cycle needs 11.
- **Breadth ≤ 50.** The total number of selected fields, aliases included, so a query cannot repeat `taskLists` under 60 aliases.

The plugin's default cost for a list is a fixed multiplier of 10 that ignores `first`. With it, a normal 20 × 20 query is rejected while a heavier 50 × 50 one passes, which is why `connectionComplexity` ties the multiplier to `first`.

The cycle stays in the schema because a relation in both directions is useful to clients, and the limits already bound its cost.

## Task ordering

Every task has an integer `position`, and in each list positions are exactly `0..n-1` (dense). The unique constraint on `(taskListId, position)` guarantees that every task has its own place in the list, and reads use `ORDER BY position`.

- **Add**: `position = number of tasks in the list`, so new tasks go to the end.
- **Delete**: the tasks after the deleted one move up by one.
- **Move**: one `updateMany` shifts the tasks between the old and the new place, then the task gets its new position.

Between the two statements of a move, the task shares a position with a shifted task. The unique constraint is therefore `DEFERRABLE` (migration `20261213160919_task_position_deferrable_unique`), and the move runs `SET CONSTRAINTS ALL DEFERRED` to check it at commit. `ALL` is used rather than the constraint's name because Prisma generates that name from the model: renaming a field would break moves at runtime only, where neither the type checker nor unit tests would notice. It is the only deferrable constraint in the schema.

### Why dense integers

`position` is the index itself: checking a target position and appending are trivial, reading is a plain `ORDER BY`, and the API can say "move to index 3".

The price is write amplification. A move rewrites every task between the old and the new place, and a delete rewrites every task after it. In PostgreSQL each rewritten row is a new row version (MVCC) with index updates and WAL, and the list stays locked meanwhile. Deleting the first task of a list of 10 000 rewrites 9 999 rows.

|                            | Dense integers (chosen)     | Integers with gaps (1000, 2000, …)    | Fractional keys (LexoRank, `fractional-indexing`) | Linked list (`prevId`)       |
| -------------------------- | --------------------------- | ------------------------------------- | ------------------------------------------------- | ---------------------------- |
| Rows written by a move     | every task in between       | 1; the whole list when a gap runs out | 1; the whole list when keys must be rebalanced    | up to 3                      |
| Rows written by a delete   | every task after it         | 1                                     | 1                                                 | up to 2                      |
| `position` is the index    | yes                         | no                                    | no                                                | no                           |
| Reading in order           | `ORDER BY position`         | `ORDER BY position`                   | `ORDER BY key, id`                                | recursive query              |
| A cursor survives a delete | no, later positions shift   | yes                                   | yes                                               | yes                          |
| Main risk                  | O(n) writes on every change | renumbering is O(n), only rarer       | keys grow; equal keys from concurrent inserts     | a broken link hides the rest |

- **Fractional keys** give each task a key between its neighbours. Floats run out of precision after about 50 inserts into the same gap, so string keys are the usual choice. They grow with repeated inserts in one place and occasionally need rebalancing, which is an O(n) write again.
- **Gaps** are the simplest step away from dense integers: most moves take a free number between neighbours, and only a full gap triggers renumbering.
- **A linked list** has cheap writes, but reading it in order needs a recursive query, and one wrong pointer loses the tail of the list.

### When to switch

Dense integers are the right trade-off while lists stay to-do sized (tens to hundreds of tasks) and are edited by one person at a time. Fractional string keys become the better choice when lists reach thousands of tasks, when moves are frequent, or when several clients edit one list in real time: then one-row writes and short locks matter more than an index-shaped `position`.

The API would change with it, from an index to `moveTask(afterId)`. That is also more robust for a client whose view of the list is out of date: an index points into a list the client may no longer see, `afterId` points at a task.

## Concurrent writes

Add, move and delete change the positions of other tasks, so two of them on the same list must not interleave. Each runs in a transaction that locks the row of the list before it reads or changes any position (`lockTaskLists` in `src/services/tasks/tasks.service.ts`):

```sql
SELECT id FROM "TaskList" WHERE id IN (...) ORDER BY id FOR UPDATE
```

- **Writes to one list wait for each other** instead of failing. Writes to different lists do not block each other. `updateTask` (title, completed) does not touch positions and takes no list lock.
- **No deadlocks between lists.** A move between lists locks both, in ID order, so opposite moves (A→B and B→A) wait for each other.
- **Existence check included.** The same query shows whether the lists exist, and gives `NOT_FOUND` if not.
- **The task is read again under the lock.** Which list to lock is known only from a read made before the lock. If the task was moved to another list in between, the transaction throws `RetryTransactionError`. A task row is never locked before its list, because the opposite order would deadlock with other transactions.
- **Retries cover the rest.** `withRetry` (`src/services/with-retry.ts`) reruns the whole transaction after `RetryTransactionError`, a serialization failure or a deadlock: up to 3 runs, waiting a random time up to 20 ms and then up to 40 ms (exponential backoff with jitter). Only if every run fails does the client get `CONFLICT`.

### Why a lock and not `SERIALIZABLE`

Serializable isolation is optimistic: transactions run in parallel, and PostgreSQL aborts one of two that turn out to overlap. That pays off when conflicts are rare. Here any two writes to one list touch the same rows, so a conflict is the normal case, and retries would become part of normal operation. Locking the parent row turns the conflict into a short wait on the server.

The isolation level is `READ COMMITTED` for a related reason. Under `SERIALIZABLE` and `REPEATABLE READ` the snapshot is taken at the first statement, before the lock is granted, so a transaction that waited would work with stale positions. Under `READ COMMITTED` every statement after the lock sees what the previous holder committed.

### Raw SQL

The lock and `SET CONSTRAINTS` are the only raw SQL in the services. They use Prisma's tagged templates (`` $queryRaw`…` ``, `` $executeRaw`…` ``), where interpolated values become bind parameters. The `…Unsafe` methods, which take a plain string, are not used anywhere in the project.

## Deleting a list

`deleteTaskList` deletes the list and all its tasks (`onDelete: Cascade`, done by PostgreSQL in the same statement) and returns the ID of the deleted list. A task cannot exist without a list (`taskListId` is required). Refusing to delete a non-empty list, or moving its tasks elsewhere, would need extra API for a case the client can handle by asking the user to confirm.

## Input validation

Every mutation takes a single `input` argument, and every input type has exactly one Zod schema in `src/schema/validations.ts`, attached to the type itself:

```ts
const AddTaskInput = builder.inputType("AddTaskInput", {
  validate: addTaskInputSchema,
  fields: (t) => ({ ... }),
});
```

- **One place per input.** Field rules and cross-field rules (`updateTask` needs `title` or `completed`) live in one schema, so the whole contract of an input can be read and unit-tested in one place.
- **On the type, not on the argument.** The schema runs wherever the type is used, so a new mutation that reuses an input type cannot skip validation.
- **`z.strictObject`.** The plugin passes the schema's output to the resolver, and `z.object` silently drops unknown keys: a field added to the GraphQL input but forgotten in the schema would just disappear. With `strictObject` the request fails instead.
- **Transforms reach the resolver**, so titles are already trimmed when they get to the service.
- **Services take the schema types** (`z.output<...>`) instead of hand-written ones.

Query arguments without an input type (`task(id)`, `tasks(taskListId, completed)`) are validated on the argument. An object schema on the whole `tasks` field would strip the connection arguments (`first`, `after`, …).

One limitation: `validate` does not change the TypeScript type of `args.input`, so removing it still type-checks. The integration test `validation.test.ts` has an invalid-input case per operation to catch that.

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

## Error handling

`AppError` (`src/errors.ts`) extends `GraphQLError` and puts a machine-readable `code` into `extensions`, next to the human-readable `message`:

| Code                    | When                                                                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `NOT_FOUND`             | An unknown ID (Prisma `P2025`)                                                                                                     |
| `BAD_USER_INPUT`        | Failed validation, a `position` out of range, a query over the limits, invalid connection arguments, a missing reference (`P2003`) |
| `CONFLICT`              | A unique constraint violation (`P2002`), or a concurrent write that failed after every retry                                       |
| `INTERNAL_SERVER_ERROR` | Everything else, masked as "Unexpected error."                                                                                     |

- **Prisma errors never reach the client.** Services map known ones with `mapPrismaError`. Yoga's `maskError` lets `AppError` through and masks unknown errors, logging them on the server.
- **Zod internals stay on the server.** `toInputIssues` keeps only `path`, `code` and `message` of each issue. Checks that need the database, such as `position` out of range, return `BAD_USER_INPUT` without `issues`.
- **An unknown list is an error, not an empty page.** To keep the common case at one query, `tasks` looks the list up only when the page comes back empty.
- **Exceptions, not typed results** (such as Neverthrow): GraphQL already has a standard error channel, and resolvers stay simple.

## Future improvements

- **A cursor that survives deletion.** Put both the cursor task's `id` and its `position` into the cursor. If the task still exists, continue after its current position, as now. If it was deleted, the tasks after it have moved up into its place, so continue with `position >= p`. Changing the cursor to only `position > p` is not enough: positions are dense, so a delete before the cursor would then skip a task, as with an offset.
- **Response caching with Redis and tags.** Each cached response is tagged with the lists and tasks it contains, and a mutation invalidates the tags of what it changes. `moveTask` and `deleteTask` also change the positions of _other_ tasks, so they must invalidate the whole list (both lists for a move between lists). A possible base is `@graphql-yoga/plugin-response-cache` with a Redis store.
- **Rate limiting and persisted queries.** The query limits bound the cost of one request, not how many requests a client sends. A per-client rate limit would cover that, and persisted queries would let a production API accept only the operations its own clients ship.
- **Fractional ordering keys** once lists outgrow dense integers, as described under [When to switch](#when-to-switch).
