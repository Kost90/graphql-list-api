# Testing

What is tested, at which level, and why. For setup, see the [README](../README.md); for the behaviour under test, see [architecture.md](architecture.md).

```bash
npm run docker:up          # integration tests need PostgreSQL
npm test                   # unit + integration
npm run test:unit          # unit tests only, no database
npm run test:integration   # integration tests only
```

## Why two levels

The correctness of ordering lives in SQL: the `updateMany` shifts, the deferred unique constraint and the row locks. A mocked Prisma client can only confirm _which calls were made_, not that the list ends up in the right order. So unit tests cover branching logic, and integration tests send real GraphQL requests through Yoga, Pothos and Zod to PostgreSQL, then check the response and, for writes, the rows in the database.

The concurrency tests show why this matters. When the writes still ran in `SERIALIZABLE` transactions, those tests found a real bug: with the pg driver adapter, a serialization failure arrived as a `DriverAdapterError`, not as the documented `P2034`, and clients got `INTERNAL_SERVER_ERROR`. The unit test had missed it because its mock threw an ideal `P2034`.

## Integration tests

Located in `test/integration/`.

- **Moving tasks**: down and up within a list (the two shift branches), into another list (both lists must stay `0..n-1`), and an unknown task → `NOT_FOUND`.
- **Concurrency**: requests run in parallel, so the final order is not fixed, and the tests check invariants instead: positions stay dense, and no task is lost or duplicated. Every request must succeed, because the list lock makes writes wait rather than fail.
  - 10 adds on one list;
  - 10 rounds of two moves on one list;
  - 8 opposite moves between two lists at once (no deadlock);
  - adds, moves and deletes on one list at once. The only accepted error here is `BAD_USER_INPUT`, for a move whose target position a concurrent delete has just removed.
- **Adding tasks**: appends to the end, also after a delete from the middle; an unknown list → `NOT_FOUND` and nothing is created.
- **Deleting**: the gap is closed; the cascade removes only the list's own tasks; unknown IDs → `NOT_FOUND` with no changes.
- **Pagination of `tasks`**: following `endCursor` returns every task once and in order; a delete before the cursor task does not shift the next page; a deleted cursor task gives an empty last page (see [Pagination](architecture.md#pagination)); an unknown list → `NOT_FOUND`, an empty list → an empty page.
- **Pagination of `taskLists`**: every list is returned once, including lists that share `createdAt`; 20 lists without `first`; at most 50 for any `first`; an empty page when there are no lists.
- **Query limits**: a normal query (20 lists × 20 tasks) passes; 50 × 50, a query that follows the `TaskList ↔ Task` cycle, and 60 aliases are rejected before any database query is made.
- **Nested `TaskList.tasks`**: each list gets only its own tasks, ordered and limited by `first`; the `completed` filter; the new order after a move; and an N+1 guard that spies on the Prisma client and checks that one `taskList.findMany` loads everything.
- **Validation**: one invalid input per operation returns `BAD_USER_INPUT` with clean `issues`; all invalid fields are reported at once; an invalid request writes nothing.

## Unit tests

Located in `test/unit/`. They use a mocked Prisma client and cover logic that does not depend on SQL:

- the Zod input schemas;
- error mapping: `mapPrismaError` for each known code, unknown errors returned unchanged, and which errors count as retryable;
- `withRetry`: reruns only after a retryable error, stops after 3 runs, rethrows the last error, and respects the backoff limits (checked with fake timers);
- the early branches of `move` (not found, out of range, same position), and a task moved to another list or deleted while the move waited for the lock;
- `create`, `update`, `delete` and `listByTaskList`: locking and isolation level, partial updates, retries, and the list lookup only for an empty page.

**Not tested on purpose:** simple CRUD that only passes data to Prisma (`addTaskList`), and the generated Prisma and Pothos code.

## The test database

Integration tests never touch the development database. They use a separate one, `tasks_list_test` by default (override it with `TEST_DATABASE_URL`). Before the run, `test/global-setup.ts`:

1. refuses to start if the database name does not end with `_test`, because the tests delete all rows;
2. creates the database if it does not exist yet;
3. applies the migrations with `prisma migrate deploy`.

All tables are truncated before each test, so every test seeds exactly the data it needs. Integration test files run one at a time because they share one database.

## Helpers

Located in `test/helpers/`.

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
| `prismaError(code)`            | A `PrismaClientKnownRequestError` with the given code (`P2025`, `P2034`, …)              |

## Vitest and `graphql@17`

`vitest.config.ts` removes Vite's `development` resolve condition. `graphql@17` ships a separate build under that condition, so without this change `src/` and `graphql-yoga` would load two copies of `GraphQLError`. Every `AppError` would then be masked as `INTERNAL_SERVER_ERROR`, but only in tests.
