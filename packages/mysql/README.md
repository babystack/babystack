# @babystack/mysql

The **real-MySQL engine adapter** for [babystack](https://github.com/babystack/babystack).

It orchestrates an actual `mysql:8.4` container through Docker (never an emulator) and owns the MySQL
lifecycle: provision, authenticated wait-ready, build a seeded `mysqldump` baseline (seed commands run in a
scrubbed environment), hand out fresh per-worker leased databases loaded from that baseline, and dispose.
The baseline is checksum-verified before every load, so a corrupt or truncated cache fails loudly instead of
serving wrong seed data.

You normally do not use it directly: `@babystack/vitest` and the `baby` CLI drive it for you.

```bash
pnpm add -D @babystack/vitest   # one package; @babystack/mysql comes transitively
```

## Table of contents

- [What it does](#what-it-does)
- [How the pieces connect](#how-the-pieces-connect)
- [What it stores and where](#what-it-stores-and-where)
- [Worked examples](#worked-examples)
- [Public surface](#public-surface)
- [Errors](#errors)
- [Design notes](#design-notes)
- [Related documents](#related-documents)

## What it does

`MysqlAdapter` implements core's `EngineAdapter`, plus two extras the CLI uses (`discover`, `ensureLease`).

| Step                | What happens                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provision`         | Mints a disposable root password (`bs_` plus 24 random hex characters), starts the container detached on an ephemeral `127.0.0.1` port with the password in `MYSQL_ROOT_PASSWORD`, and stamps the owner label, the run label and any labels you passed.                                                                                                                       |
| `waitReady`         | Retries an authenticated `SELECT 1` **over TCP** (`-h 127.0.0.1`) inside the container, for up to 120 s. TCP matters: the image runs a temporary `--skip-networking` server while it initialises its data directory, and a unix-socket probe can pass during that window and then fail when the real server restarts.                                                         |
| `buildBaseline`     | Creates an empty build database (`babystack_<service>_build`), runs your `baseline.build` commands on the host against it, runs `mysqldump` inside the container, strips `DEFINER=` clauses, writes `dump.sql`, records its sha256, and drops the build database. The dump flags are `--routines --events --triggers --set-gtid-purged=OFF --column-statistics=0 --hex-blob`. |
| `openLease`         | Drops and recreates the key's database (`babystack_<service>_w<key>`), verifies the dump's sha256 against the recorded checksum, then loads it. Always fresh. If anything fails after the `CREATE`, it drops the half-loaded database before rethrowing.                                                                                                                      |
| `ensureLease`       | Like `openLease`, but if the key's database already exists it just returns its URL and wipes nothing. This is what `baby home` uses.                                                                                                                                                                                                                                          |
| `closeLease`        | Drops the lease's database.                                                                                                                                                                                                                                                                                                                                                   |
| `env(lease)`        | Returns the connection env: `DATABASE_URL`, `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`.                                                                                                                                                                                                                                                     |
| `discover(service)` | Finds a **running** container by its labels (started by an earlier process) and rebuilds the `Instance`, recovering the password with `docker inspect`. Returns `undefined` if none is up.                                                                                                                                                                                    |
| `dispose`, `logs`   | Remove the container and its volumes (idempotent); return container logs.                                                                                                                                                                                                                                                                                                     |

The seed commands run through `sh -c` with an environment made of the caller-approved basics plus the minted
connection variables for the build database (`DATABASE_URL`, `MYSQL_*`). The minted variables are applied
last, so nothing in the approved basics can override them. No ambient application or database secret from
your shell reaches a seed command.

## How the pieces connect

```
 @babystack/vitest ──┐
 @babystack/cli ─────┼──► @babystack/runtime ──► MysqlAdapter  (this package; implements EngineAdapter)
                     │                              │
                     │                              ├─► DockerBackend  (@babystack/docker)
                     │                              │      docker run / exec / rm / ps / inspect
                     │                              │
                     │                              ├─► CommandRunner  (host: your migrate + seed commands)
                     │                              │
                     │                              └─► filesystem: <cacheDir>/baselines/<service>/dump.sql

 container: ONE mysqld
   ├─ babystack_db_build     (exists only while the baseline is being built)
   ├─ babystack_db_w1        (lease for worker/key "1", loaded from dump.sql)
   ├─ babystack_db_w2        (lease for worker/key "2")
   └─ babystack_db_wagent    (the CLI's single lease, key "agent")
```

One `mysqld` serves many databases. The database name is a deterministic function of the service name and
the lease key, so re-acquiring a key drops and recreates exactly that database.

## What it stores and where

| What                                | Where                                                                                                                      | Notes                                                                                                                            |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Baseline dump (`dump.sql`)          | `<cacheDir>/baselines/<service>/dump.sql`, with `cacheDir` defaulting to `.babystack/cache` (resolved to an absolute path) | **Plaintext SQL of your seeded data.** It is written to a temp file and renamed into place, so a crash cannot leave a torn dump. |
| Baseline metadata (`baseline.json`) | Beside the dump, written by `@babystack/runtime` for the CLI path                                                          | `{ service, ref, checksum, createdAt, bytes, invalidation }`. Holds no secrets.                                                  |
| The minted password                 | The container's environment only                                                                                           | Recovered with `docker inspect`; never written to a file by babystack.                                                           |
| Databases and data                  | Inside the container                                                                                                       | Removed with the container (`docker rm -f -v`).                                                                                  |

**Add `.babystack/` to your `.gitignore`.** The dump contains whatever your seed inserts, and it is a
machine-local cache. Never commit it.

The directory layout under `.babystack/cache` depends on who is calling (this is done by
`@babystack/runtime`, which passes the `cacheDir` into this adapter):

```
.babystack/cache/
  runs/<runId>/baselines/<service>/dump.sql                    Vitest path: one directory per test run, removed when the run ends
  projects/<projectId>/baselines/<service>/dump.sql            CLI path: one directory per project
  projects/<projectId>/baselines/<service>/baseline.json       CLI path: reload + reuse metadata
```

## Worked examples

Status: **implemented**. Most code should go through `@babystack/vitest` or the `baby` CLI; the direct form
below is for building your own consumer.

**1. Construct and use the adapter.**

```ts
import { MysqlAdapter } from '@babystack/mysql'
import { DockerBackend, NodeCommandRunner, SystemClock } from '@babystack/docker'

const runner = new NodeCommandRunner()
const clock = new SystemClock()
const docker = new DockerBackend({ runner, clock })
const adapter = new MysqlAdapter({
  docker,
  clock,
  runner,
  options: { image: 'mysql:8.4', cacheDir: '.babystack/cache' },
})

const instance = await adapter.provision({ service: 'db', engine: 'mysql' })
await adapter.waitReady(instance)
const baseline = await adapter.buildBaseline(instance, {
  commands: ['pnpm db:migrate', 'pnpm db:seed'],
  env: { PATH: process.env.PATH ?? '' }, // the COMPLETE env for the seed commands, plus the minted DB vars
})
const lease = await adapter.openLease(instance, baseline, 'worker1')
console.log(adapter.env(lease).DATABASE_URL) // mysql://root:<minted>@127.0.0.1:<port>/babystack_db_wworker1
await adapter.dispose(instance)
```

**2. What a baseline looks like on disk.**

```
.babystack/cache/baselines/db/dump.sql      -- mysqldump output, DEFINER clauses removed
```

**3. Normalising definers.** `normalizeDefiners` is exported and only touches the version-comment form
mysqldump emits, so row data that happens to contain the same text is left alone.

```ts
import { normalizeDefiners } from '@babystack/mysql'

normalizeDefiners('/*!50017 DEFINER=`root`@`localhost`*/ ...')
// → '/*!50017*/ ...'
```

## Public surface

| Export                   | Kind     | Notes                                                                                                                                                   |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MysqlAdapter`           | class    | `new MysqlAdapter(deps: MysqlAdapterDeps)`. Implements `EngineAdapter`; also `discover` and `ensureLease`.                                              |
| `MysqlAdapterOptions`    | type     | `{ image?, containerPort?, cacheDir? }`. Defaults: `mysql:8.4`, `3306`, `.babystack/cache`.                                                             |
| `MysqlAdapterDeps`       | type     | `{ docker, clock, runner, mintSecret?, runId?, labels?, options? }`. `labels` are stamped on the container **and** used by `discover` to find it again. |
| `normalizeDefiners(sql)` | function | Strips `DEFINER=` clauses from a dump.                                                                                                                  |

Lease keys (`VITEST_POOL_ID` under Vitest, `agent` in the CLI) and service names are restricted to letters,
digits and underscores, because they become part of a backtick-quoted SQL identifier. Keys are 1-64
characters; service names are 1-32 and are checked by `defineConfig`.

See the [API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md#7-babystackmysql).

## Errors

| Code                    | Raised by                                                 | What you see                                                                                                                                                                                                          |
| ----------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PROVISION_FAILED`      | `provision`, `discover`, any call that needs the password | `instance is missing its minted root password`, or `container <id> is missing MYSQL_ROOT_PASSWORD`. Docker-level failures also surface as `PROVISION_FAILED` from `@babystack/docker`.                                |
| `DOCKER_UNAVAILABLE`    | `discover`                                                | `docker ps failed: <stderr>`, from `@babystack/docker`'s `find`, when Docker cannot list containers.                                                                                                                  |
| `WAIT_READY_TIMEOUT`    | `waitReady`                                               | `container <id> not ready after 120000ms`.                                                                                                                                                                            |
| `BASELINE_BUILD_FAILED` | `buildBaseline`                                           | `seed command failed (<command>): <stderr>`, `mysqldump failed: <stderr>`, or `mysql failed: <stderr>` for the build-database statements. Output is passed through `redactSecrets` together with the minted password. |
| `BASELINE_CORRUPT`      | `openLease`, `ensureLease`                                | `baseline at <path> failed its integrity check (expected sha256:…, got sha256:…) — the cache is corrupt or truncated; rebuild it.` The just-created database is dropped first.                                        |
| `LEASE_FAILED`          | `openLease`, `ensureLease`, `closeLease`                  | `lease key "<key>" is invalid — use only letters, digits, and underscores (1–64 chars).`, `mysql failed: <stderr>`, or `baseline load failed for <database>: <stderr>`.                                               |
| `DISPOSE_FAILED`        | `dispose`                                                 | `docker rm failed for <id>: <stderr>` (from `@babystack/docker`).                                                                                                                                                     |

To recover from `BASELINE_CORRUPT`, rebuild: delete the affected `.babystack/cache` directory, or run
`baby wake --rebuild` / set `BABYSTACK_NO_CACHE=1`.

## Design notes

- **Never emulate.** It runs the real `mysql` image and the real `mysqldump`/`mysql` clients.
- **Trust cliff.** A cache that serves stale or wrong seed is worse than no cache, so the dump is
  checksum-verified before every load and written atomically.
- **Credential boundary.** The password is passed by variable name, never on a command line: to
  `docker run` as `MYSQL_ROOT_PASSWORD`, and to `mysql` and `mysqldump` as `MYSQL_PWD`. So it is absent from
  process listings and from MySQL's "password on the command line" warning.
- **Fidelity.** You test against the real open-source MySQL, not a managed variant (Aurora, for example).

## Related documents

- [`@babystack/docker`](https://github.com/babystack/babystack/blob/main/packages/docker/README.md): the Docker layer it drives.
- [`@babystack/runtime`](https://github.com/babystack/babystack/blob/main/packages/runtime/README.md): decides cache directories and when to reuse a baseline.
- [Architecture guide](https://github.com/babystack/babystack/blob/main/docs/guide/architecture.md)
- [API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md)
- [Root README](https://github.com/babystack/babystack/blob/main/README.md)

Licensed **Apache-2.0**.
