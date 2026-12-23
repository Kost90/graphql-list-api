# Tasks List API

[![CI](https://github.com/Kost90/tasks-list-api/actions/workflows/ci.yml/badge.svg)](https://github.com/Kost90/tasks-list-api/actions/workflows/ci.yml)

A GraphQL API for to-do lists with manually ordered tasks. Tasks can be reordered within a list or moved between lists, and the order stays correct when several requests change the same list at once.

Built with TypeScript, GraphQL Yoga, Pothos, Prisma and PostgreSQL.

## Highlights

- **Ordering that holds under concurrency.** Positions in a list are always `0..n-1`. Parallel adds, moves and deletes wait for each other on a row lock instead of failing.
- **No N+1 queries.** Nested tasks are loaded together with their lists, and an integration test guards it.
- **Cursor pagination** on every collection, following the Relay connection spec.
- **Bounded query cost.** Complexity, depth and breadth are checked before any resolver runs.
- **Consistent errors.** Zod validates every input, clients get a machine-readable `code`, and database errors never leak.
- **Tested against real PostgreSQL**, including parallel writes to the same list.

## Tech stack

| Area           | Tool                                                                     |
| -------------- | ------------------------------------------------------------------------ |
| Runtime        | Node.js ≥ 24, TypeScript (strict, ESM)                                   |
| GraphQL server | [GraphQL Yoga](https://the-guild.dev/graphql/yoga-server)                |
| Schema builder | [Pothos](https://pothos-graphql.dev/) (code-first)                       |
| Validation     | [Zod](https://zod.dev/)                                                  |
| Database       | PostgreSQL 18, [Prisma 7](https://www.prisma.io/) + `@prisma/adapter-pg` |
| Tests          | [Vitest](https://vitest.dev/) + `vitest-mock-extended`                   |
| Code quality   | [Biome](https://biomejs.dev/), lefthook pre-commit hook, GitHub Actions  |

## API at a glance

| Operation                 | Description                                                         |
| ------------------------- | ------------------------------------------------------------------- |
| `query taskLists`         | All lists, oldest first, paginated                                  |
| `query tasks`             | Tasks of one list by position, paginated, can filter by `completed` |
| `query task`              | One task by ID                                                      |
| `query health`            | Health check                                                        |
| `mutation addTaskList`    | Create an empty list                                                |
| `mutation deleteTaskList` | Delete a list with all its tasks                                    |
| `mutation addTask`        | Append a task to the end of a list                                  |
| `mutation updateTask`     | Change the title and/or completion status                           |
| `mutation moveTask`       | Move a task to a position in its own list or in another one         |
| `mutation deleteTask`     | Delete a task and close the gap it leaves                           |

Lists with their first open tasks, in one request:

```graphql
query {
  taskLists(first: 10) {
    edges {
      node {
        title
        taskCount
        tasks(first: 5, completed: false) {
          edges {
            node {
              id
              title
              position
            }
          }
        }
      }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}
```

Move a task to the top of another list (omit `taskListId` to reorder within the same list):

```graphql
mutation {
  moveTask(input: { id: "<task id>", taskListId: "<list id>", position: 0 }) {
    id
    position
    taskList {
      title
    }
  }
}
```

Errors carry a stable `code` (response shortened):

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

## Architecture

```mermaid
flowchart LR
  Client --> Yoga["GraphQL Yoga<br/>HTTP, error masking"]
  Yoga --> Pothos["Pothos schema<br/>query limits, Zod validation"]
  Pothos --> Services["Services<br/>transactions, locks, retries"]
  Services --> Prisma["Prisma Client"]
  Prisma --> DB[("PostgreSQL")]
```

```text
prisma/            Data model and SQL migrations
src/
├── schema/        GraphQL types, queries, mutations, Zod schemas
├── services/      Business logic and data access
├── errors.ts      Error classes and mapping of Prisma errors
└── yoga.ts        Server setup and error masking
test/
├── unit/          Mocked Prisma, no database
└── integration/   Real GraphQL requests against PostgreSQL
docs/              Design decisions and testing notes
```

## Design decisions

- **Dense integer positions.** `position` is the real index of a task, which keeps reads and the API simple at the cost of O(n) writes per move. That fits to-do sized lists; the docs compare it with gaps, fractional keys and linked lists, and say when to switch. [Read more](docs/architecture.md#task-ordering)
- **Row locks instead of `SERIALIZABLE`.** Any two writes to one list overlap, so optimistic isolation would mostly produce conflicts to retry. Locking the list row (`SELECT … FOR UPDATE`) turns a conflict into a short wait. [Read more](docs/architecture.md#concurrent-writes)
- **Cursors instead of offsets.** A page boundary is tied to a task, so a delete earlier in the list does not shift the next page. [Read more](docs/architecture.md#pagination)
- **Query cost tied to page size.** The complexity of a connection is multiplied by its `first` argument, so asking for fewer rows makes a query cheaper. [Read more](docs/architecture.md#query-limits)
- **One Zod schema per input type.** Validation is attached to the GraphQL type itself, so a new mutation that reuses the type cannot skip it. [Read more](docs/architecture.md#input-validation)

## Getting started

You need Node.js 24 or newer and Docker with Docker Compose.

```bash
git clone https://github.com/Kost90/tasks-list-api.git
cd tasks-list-api

npm install
cp .env.example .env

npm run docker:up         # start PostgreSQL
npm run db:deploy         # apply the migrations
npm run prisma:generate   # generate the Prisma client (git-ignored)
npm run dev               # start the server in watch mode
```

Open <http://localhost:4000/graphql> to explore the API in GraphiQL.

### Scripts

| Script                | Description                                         |
| --------------------- | --------------------------------------------------- |
| `npm run dev`         | Start the server in watch mode                      |
| `npm run build`       | Generate the Prisma client and compile to `dist/`   |
| `npm start`           | Run the compiled server                             |
| `npm run typecheck`   | Type-check the source and the tests                 |
| `npm run check`       | Check lint, formatting and import order (read-only) |
| `npm run lint:fix`    | Same checks, with fixes                             |
| `npm run db:migrate`  | Create and apply a migration after a schema change  |
| `npm run db:studio`   | Open Prisma Studio                                  |
| `npm run docker:down` | Stop PostgreSQL                                     |

### Environment variables

The defaults in [.env.example](.env.example) work with the bundled Docker Compose setup.

| Variable            | Description                                                                 |
| ------------------- | --------------------------------------------------------------------------- |
| `NODE_ENV`          | Runtime environment; `production` turns GraphiQL off                        |
| `PORT`              | HTTP port, `4000` by default                                                |
| `DATABASE_URL`      | PostgreSQL connection string                                                |
| `TEST_DATABASE_URL` | Database for integration tests (optional, the name must end in `_test`)     |
| `POSTGRES_*`        | User, password, database name and host port of the Docker Compose container |

`npm start` loads `.env` if the file exists; in production, set the variables in the host environment instead.

## Testing

```bash
npm test                   # everything (needs npm run docker:up)
npm run test:unit          # no database needed
npm run test:integration   # creates and migrates its own test database
```

Unit tests cover branching logic with a mocked Prisma client. Integration tests send GraphQL requests through the whole stack and check the response and the database state, because the ordering guarantees live in SQL and a mock cannot verify them. See [docs/testing.md](docs/testing.md) for what is covered and why.

## Roadmap

- Rate limiting per client and persisted queries
- A pagination cursor that survives deletion of the task it points to
- Response caching with Redis and tag-based invalidation
- Fractional ordering keys for very large lists

Details are in [Future improvements](docs/architecture.md#future-improvements).

## Development notes

I designed the API and wrote most of the core logic (data model, services, GraphQL schema) by hand. I used Claude Code as an assistant for research, tooling configuration, part of the tests and the documentation, and reviewed its output. The rules it works under are in [CLAUDE.md](CLAUDE.md).
