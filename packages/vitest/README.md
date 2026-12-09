# @babystack/vitest

The **Vitest integration** for [babystack](https://github.com/babystack/babystack): fresh, seeded, isolated
real MySQL for your integration tests, with **no changes to your test code**.

Add three settings to `vitest.config.ts` and your tests read `process.env.DATABASE_URL` exactly as they do
in production. One `mysqld` container is provisioned once and seeded into a baseline; each Vitest worker
gets its own fresh database loaded from it (keyed by `VITEST_POOL_ID`), so tests run in parallel against
isolated real databases.

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globalSetup: '@babystack/vitest/global-setup',
    setupFiles: ['@babystack/vitest/setup'],
    pool: 'forks',
  },
})
```

```bash
pnpm add -D @babystack/vitest   # one package; it pulls the engine (core, mysql, docker) transitively
```

Your `babystack.config.ts` imports `defineConfig` from `@babystack/vitest` (re-exported here, so this is
the only package you install for tests). A running Docker engine is required.

## Table of contents

- [What it does](#what-it-does)
- [How the pieces connect](#how-the-pieces-connect)
- [What it stores and where](#what-it-stores-and-where)
- [Worked examples](#worked-examples)
- [Public surface](#public-surface)
- [Environment variables](#environment-variables)
- [Errors](#errors)
- [Constraints](#constraints)
- [Related documents](#related-documents)

## What it does

| Entry point                      | Runs                                   | Does                                                                                                                                                                                                              |
| -------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@babystack/vitest/global-setup` | once, in the main Vitest process       | Loads the config, checks Docker, provisions the container, waits until it accepts authenticated connections, builds the seeded baseline, publishes `{ instance, baseline }` to workers, and returns the teardown. |
| `@babystack/vitest/setup`        | before each test **file**, in a worker | Opens a **fresh** database for this worker from the baseline (dropping and recreating it), and copies the connection env into `process.env` before any test or app module runs.                                   |
| `@babystack/vitest`              | on import                              | Re-exports `defineConfig` and the config types, plus programmatic helpers from `@babystack/runtime`.                                                                                                              |

The baseline is rebuilt on **every** Vitest run (there is no cross-run reuse on this path), and the
container is removed at the end of the run. Each test file starts from exactly the seeded baseline.

## How the pieces connect

```
 main process                                                 worker process (one per VITEST_POOL_ID, pool: 'forks')
 ────────────                                                 ───────────────────────────────────────────────────────
 global-setup
   provisionStack ──► container: ONE mysqld ◄───────────────── setup (per test file)
        │              baseline built once                          leaseEnv(instance, baseline, VITEST_POOL_ID)
        │                  │                                            │  drop + create babystack_<svc>_w<id>
        └─ provide('babystack', { instance, baseline }) ──────────►     │  load dump.sql (checksum-verified)
                           │                                            ▼
                           │                                      process.env.DATABASE_URL, MYSQL_* = this worker's DB
                           ▼
 teardown ─► dispose the container (unless test.cleanup is 'keep') ─► remove the run's seed-dump folder       your tests run, reading DATABASE_URL
```

`provide` / `inject` carries only serialisable data (the instance coordinates and the baseline record)
across the process boundary. The password travels inside the instance; it is never written to disk.

## What it stores and where

- **Baseline cache:** `.babystack/cache/runs/<runId>/baselines/<service>/dump.sql` under the directory you run
  Vitest from, a plaintext SQL dump of your seeded data. Each run gets its own directory, so two Vitest
  runs in one project (watch mode in two terminals, say) cannot corrupt each other's baseline. The
  directory is removed when the run ends, whether the container is destroyed or kept. If it cannot be removed,
  the run still passes and prints one warning. A directory left by an interrupted run (the process was killed
  before teardown) is removed at the start of a later run, but only if it is a run folder (`bs_` and 12 hex
  digits, not a symlink), is more than a day old, and its container is no longer running; Docker being
  unreachable keeps it. A watch-mode session re-reads its dump while its container lives, so a live run's
  folder is never touched. **Add `.babystack/` to
  your `.gitignore`.**
- **Container:** found by Docker labels (`babystack=1`, `babystack.run=<runId>`); there is no state file.
  It is removed at teardown.
- **Databases:** inside the container only, named `babystack_<service>_w<VITEST_POOL_ID>`.

## Worked examples

Status: **implemented**.

**1. The full setup.**

```ts
// babystack.config.ts
import { defineConfig } from '@babystack/vitest'

export default defineConfig({
  services: {
    db: {
      engine: 'mysql',
      image: 'mysql:8.4',
      baseline: { build: ['pnpm db:migrate', 'pnpm db:seed'] },
    },
  },
})
```

Your `db:migrate` and `db:seed` commands run **once** against a throwaway build database whose connection
string is in their `DATABASE_URL` (and `MYSQL_*`), then the result is dumped as the baseline.

**2. A test.** No babystack import.

```ts
// users.test.ts
import { test, expect } from 'vitest'
import { connect } from './db' // your code; reads process.env.DATABASE_URL lazily

test('starts from the seeded baseline', async () => {
  const db = await connect()
  const [rows] = await db.query('SELECT COUNT(*) AS n FROM users')
  expect(rows[0].n).toBe(1) // exactly the seeded row, whatever other files did
})
```

**3. Keep the container for inspection.**

```ts
defineConfig({
  services: { db: { engine: 'mysql', test: { cleanup: 'keep' } } },
})
// after the run: docker rm -f <the id printed in the log>   (or `baby sleep`)
```

A runnable app is in
[`examples/users-api`](https://github.com/babystack/babystack/tree/main/examples/users-api).

## Public surface

| Export                                                                                                                                                          | Kind                 | Notes                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@babystack/vitest/global-setup` (default export)                                                                                                               | function             | Vitest `globalSetup`.                                                                                                                                                   |
| `teardown(stack, cleanup, removeRunCache)` from `@babystack/vitest/global-setup`                                                                                | function             | Disposes the stack, or logs and keeps it for `cleanup: 'keep'`; then removes the run's seed-dump folder (a failure only warns). Exported so both branches are testable. |
| `@babystack/vitest/setup`                                                                                                                                       | module               | Vitest `setupFiles` entry (ESM only).                                                                                                                                   |
| `defineConfig`                                                                                                                                                  | function (re-export) | From core.                                                                                                                                                              |
| `BabystackConfig`, `ServiceConfig`, `MysqlService`, `BaselineConfig`, `TestPolicy`                                                                              | types (re-export)    | From core.                                                                                                                                                              |
| `loadConfig`, `provisionStack`, `leaseEnv`, `resolveMysqlService`, `toProvisionSpec`, `toSeedSpec`, `buildEnvAllowlist`, `createMysqlAdapter`, `AdapterOptions` | re-exports           | From `@babystack/runtime`; advanced.                                                                                                                                    |

The package is ESM-only and has a peer dependency on `vitest >=4`, the major CI tests. Full details:
[API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md#4-babystackvitest).

## Environment variables

| Variable                                                                                     | Direction | Meaning                                                         |
| -------------------------------------------------------------------------------------------- | --------- | --------------------------------------------------------------- |
| `VITEST_POOL_ID`                                                                             | read      | Set by Vitest; keys each worker's database. Required.           |
| `BABYSTACK_CONFIG`                                                                           | read      | Path to the config file; default `./babystack.config.ts`.       |
| `DATABASE_URL`, `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` | written   | Injected into each worker's `process.env` for its own database. |

## Errors

| Code                                                                                           | Raised by                      | What you see                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CONFIG_INVALID`                                                                               | `setup`, under a non-fork pool | ``babystack requires `pool: 'forks'` — the 'threads'/'vmThreads' pools share one process.env across workers, so they'd collide on DATABASE_URL. Set `pool: 'forks'` in vitest.config.``                                              |
| `CONFIG_INVALID`                                                                               | `setup`                        | ``VITEST_POOL_ID is not set — babystack requires `pool: 'forks'` so each worker gets its own database.``                                                                                                                             |
| `CONFIG_INVALID`                                                                               | `global-setup`                 | Config problems: no default export, an invalid service, `Exactly one service is supported; got N.`, `Only the 'mysql' engine is supported; service "<name>" is '<engine>'.`                                                          |
| `CONFIG_NOT_FOUND`                                                                             | `global-setup`                 | `No babystack config at <absolute path>. Run from the folder that holds babystack.config.ts, or set BABYSTACK_CONFIG (or pass the path) to point at it.`                                                                             |
| `DOCKER_UNAVAILABLE`                                                                           | `global-setup`                 | ``Docker engine is not reachable — is it running? Check with `docker info`.``                                                                                                                                                        |
| `BASELINE_BUILD_FAILED`                                                                        | `global-setup`                 | A `baseline.build` command exited non-zero: `seed command failed (<command>): <stderr>` (secrets redacted). The run aborts and the container is removed.                                                                             |
| `PROVISION_FAILED`, `WAIT_READY_TIMEOUT`, `LEASE_FAILED`, `BASELINE_CORRUPT`, `DISPOSE_FAILED` | `global-setup` / `setup`       | See the [`@babystack/mysql`](https://github.com/babystack/babystack/blob/main/packages/mysql/README.md#errors) and [`@babystack/docker`](https://github.com/babystack/babystack/blob/main/packages/docker/README.md#errors) READMEs. |

A failure in `global-setup` stops the whole run before any test starts. A failure in `setup` fails the test
file that triggered it.

## Constraints

- **`pool: 'forks'` is required.** Under `threads` or `vmThreads`, workers share one `process.env`, so
  `DATABASE_URL` would be last-write-wins and tests could silently hit another worker's database. The setup
  file refuses to run there.
- **Read `DATABASE_URL` lazily.** The setup file injects it before your test modules load, but a module that
  reads it at import time in another context can still see it too early. `baby doctor` scans `src/` for the
  common forms.
- **`cleanup: 'keep-on-failure'` is accepted but behaves like `'destroy'`:** Vitest's `globalSetup` teardown
  does not receive the run result.
- One service, and it must be `mysql`, today.

## Related documents

- [Getting started](https://github.com/babystack/babystack/blob/main/docs/guide/getting-started.md): step-by-step setup.
- [CI guide](https://github.com/babystack/babystack/blob/main/docs/guide/ci.md)
- [API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md)
- [`@babystack/runtime`](https://github.com/babystack/babystack/blob/main/packages/runtime/README.md): the shared layer under this package.
- [Root README](https://github.com/babystack/babystack/blob/main/README.md)

Licensed **Apache-2.0**.
