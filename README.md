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

- Node.js **24 or newer** (`nvm use` picks up the version from `.nvmrc`)
- npm
- Docker + Docker Compose (for the local database)

## Getting started

```bash
# 1. Use the project Node version
nvm use

# 2. Install dependencies
npm install

# 3. Create your local env file and adjust values if needed
cp .env.example .env

# 4. Start PostgreSQL
npm run docker:up

# 5. Apply database migrations and generate the Prisma client
npm run db:migrate

# 6. Start the dev server (watch mode)
npm run dev
```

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
| `npm run db:migrate`       | Create and apply a migration in development                    |
| `npm run db:deploy`        | Apply pending migrations (production / CI)                     |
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
│   ├── integration/       # Integration tests (real PostgreSQL)
│   ├── helpers/           # Seeding, assertions, GraphQL client, Prisma mock
│   ├── setup/             # Per-file setup (clean tables before each test)
│   └── global-setup.ts    # Creates and migrates the test database
├── vitest.config.ts       # Vitest projects: unit and integration
├── prisma.config.ts       # Prisma CLI configuration
├── docker-compose.yml     # Local PostgreSQL
├── biome.json             # Biome lint/format config
└── tsconfig.json
```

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
| `createPrismaMock()`           | Deep mock of `PrismaClient` for unit tests; `$transaction` runs its callback on the mock |

### What is tested and why

> Draft: update it to match the final tests.

**`moveTask` is tested mainly against a real PostgreSQL.** Its correctness depends on the database, not on TypeScript branching: the ranges in the `updateMany` shifts, the `DEFERRABLE` unique constraint on `(taskListId, position)`, which is checked at commit, and the `Serializable` transaction. With a mocked Prisma client, a test could only check that the service calls Prisma with the arguments we wrote. It would not catch an off-by-one in a range or a unique-constraint violation in the middle of a shift, and those are the bugs most likely to happen here.

The cases chosen are the ones most likely to break:

- **Moving within one list, down and up**, including the edges (first → last, last → first) and neighbours (swapping adjacent tasks). The two directions use different ranges (`gt/lte` and `gte/lt`), so an off-by-one there is the most likely bug.
- **Moving to the same position** does nothing and does not change other tasks.
- **Moving to the end** (`position` = number of other tasks) is valid; **one past it** is rejected with `BAD_USER_INPUT` and the data is not changed.
- **Moving to another list**: the gap in the source list is closed, the tasks in the target list from `position` onwards shift down, and moving into an **empty list** works.
- **Unknown task or target list** → `NOT_FOUND`, nothing is changed.
- **Concurrent moves in the same list**: every call either succeeds or fails with `CONFLICT` (a serialization failure the client can retry), and positions are never duplicated or skipped.

After every case the test checks the main invariant with `expectDensePositions`: in each affected list, positions are exactly `0..n-1`.

**Unit tests** cover logic that does not depend on SQL and is cheap to test in isolation:

- the Zod input schemas (for example, a negative `position` or a non-UUID `id`);
- `mapPrismaError`: `P2025` → `NOT_FOUND`, `P2002`/`P2034` → `CONFLICT`, unknown errors returned unchanged so Yoga masks them;
- the early branches of `move` (task not found, position out of range), using a mocked Prisma client.

**One integration test through the GraphQL layer** sends moveTask through Yoga (in-process, no HTTP server) to check the wiring: invalid input comes back as BAD_USER_INPUT with the validation issues, and internal errors are masked.

**Not tested on purpose:** simple CRUD that only passes data to Prisma (`createTaskList`, `updateTask`), and the generated Prisma/Pothos code.

> Note: `vitest.config.ts` removes Vite's `development` resolve condition. `graphql@17` ships a separate build under that condition, so without this change `src/` and `graphql-yoga` would load two copies of `GraphQLError`. Every `AppError` would then be masked as `INTERNAL_SERVER_ERROR`, but only in tests.
