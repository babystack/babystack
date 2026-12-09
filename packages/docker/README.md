# @babystack/docker

The generic Docker **muscle** for [babystack](https://github.com/babystack/babystack). It shells out to the
`docker` CLI to provision, probe, exec into, dispose and garbage-collect real containers. It is
engine-agnostic: MySQL (and later Redis and others) specifics live in their own adapters, which _drive_ this
package. You normally never import it directly; `@babystack/mysql` does.

## Table of contents

- [What it does](#what-it-does)
- [How the pieces connect](#how-the-pieces-connect)
- [What it stores and where](#what-it-stores-and-where)
- [Worked examples](#worked-examples)
- [Public surface](#public-surface)
- [Environment variables](#environment-variables)
- [Errors](#errors)
- [Design notes](#design-notes)
- [Tests](#tests)
- [Related documents](#related-documents)

## What it does

`DockerBackend` methods:

| Method                             | Behaviour                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isAvailable()`                    | Runs `docker info`; returns a boolean and never throws (`docker` missing from `PATH` is just `false`).                                                                                                                                                                                                                             |
| `provision(options)`               | `docker run -d` with the owner label, an optional run label, extra labels and env, publishing the container port on an ephemeral `127.0.0.1` host port. Env values are passed **by name** (`-e NAME`), like `exec`. Returns `{ id, host, port }`.                                                                                  |
| `hostPort(id, containerPort)`      | `docker port`; returns the loopback host and the mapped port.                                                                                                                                                                                                                                                                      |
| `find(labels)`                     | `docker ps -q` filtered by all given labels: the **running** containers that match. This is how a later command rediscovers a container. A failed `docker ps` throws `DOCKER_UNAVAILABLE`.                                                                                                                                         |
| `inspectEnv(id)`                   | `docker inspect` of the container's env as a name-to-value map (used to recover a minted password that lives only in Docker).                                                                                                                                                                                                      |
| `exec(id, argv, { stdin?, env? })` | `docker exec`. Env values are forwarded **by name** (`-e NAME`), so a secret never appears in an argv.                                                                                                                                                                                                                             |
| `waitReady(id, probe, options?)`   | Retries an authenticated probe command inside the container until it exits 0 (not a bare port ping). Defaults: 30 000 ms timeout, 500 ms interval, measured with the injected `Clock`.                                                                                                                                             |
| `logs(id)`                         | `docker logs`, stdout and stderr joined (diagnostics).                                                                                                                                                                                                                                                                             |
| `dispose(id)`                      | `docker rm -f -v`: the container **and** its volumes. Idempotent: "no such container" is success.                                                                                                                                                                                                                                  |
| `gc({ exceptRunId? })`             | Removes every container carrying the owner label (running or stopped), optionally sparing one run id. Returns the removed ids. A failed `docker ps` throws `DOCKER_UNAVAILABLE`; ids that could not be removed (after trying every one) throw one `DISPOSE_FAILED` naming them. Never touches a container without the owner label. |

Also exported: `NodeCommandRunner` and `SystemClock` (the real `CommandRunner` and `Clock` ports from core),
`dockerEnvAllowlist`, and the constants `OWNER_LABEL` and `RUN_LABEL`.

## How the pieces connect

```
 @babystack/mysql  (MysqlAdapter)
        │  calls provision / waitReady / exec / dispose / find / inspectEnv
        ▼
 DockerBackend ── every command as an argv array ──► CommandRunner (port from @babystack/core)
        │                                                   │
        │ time (deadlines, sleeps)                          ├─ NodeCommandRunner  (real: spawn, no shell)
        ▼                                                   └─ a fake in unit tests (asserts exact argv)
   Clock (port) ─ SystemClock (real) or FakeClock (tests)

 runner ──► `docker …` CLI ──► Docker engine ──► the container
```

All I/O flows through the injected `CommandRunner`, so the whole backend is unit-tested against a fake that
asserts the exact `docker` argv, with zero Docker. Real behaviour is covered by integration tests.

## What it stores and where

This package writes **no files** and keeps **no state of its own**. Docker is the state.

- **Labels are the source of truth for a running stack.** Every container it starts carries
  `babystack=1` (`OWNER_LABEL`). A run id, when supplied, is stamped as `babystack.run=<id>` (`RUN_LABEL`).
  Callers add their own labels; the CLI adds `babystack.project=<hash of the config path>` so `baby home`,
  `baby reset` and `baby sleep` find the exact container `baby wake` started.
- **The minted password lives only in the container's environment** (`MYSQL_ROOT_PASSWORD`) and is read
  back with `docker inspect` when needed. It is never written to a file by babystack.
- **No secret in an argv.** `provision` and `exec` pass env to `docker` by name (`-e NAME`); each value rides
  in the `docker` process's own environment, so the host's process list never shows it. A name must not be
  one the `docker` CLI itself reads (`PATH`, `HOME`, `DOCKER_*`), since it would replace that setting for
  the call.
- There is no daemon, no PID file and no lock file.

## Worked examples

Status: **implemented**.

**1. Provision, wait, exec, dispose.**

```ts
import { DockerBackend, NodeCommandRunner, SystemClock } from '@babystack/docker'

const docker = new DockerBackend({ runner: new NodeCommandRunner(), clock: new SystemClock() })

if (!(await docker.isAvailable())) throw new Error('start Docker first')

const { id, port } = await docker.provision({
  image: 'mysql:8.4',
  containerPort: 3306,
  env: { MYSQL_ROOT_PASSWORD: 'throwaway' },
  labels: { 'babystack.project': 'demo' },
  runId: 'run1',
})
console.log(`mysql is on 127.0.0.1:${port}`)

// Probe with the password forwarded by name (MYSQL_PWD), not in argv.
await docker.waitReady(id, ['mysql', '-h', '127.0.0.1', '-uroot', '-e', 'SELECT 1'], {
  timeoutMs: 120_000,
  env: { MYSQL_PWD: 'throwaway' },
})

await docker.dispose(id) // removes the container and its volumes; safe to call twice
```

**2. Reaping leftovers from a crashed run.**

```ts
const removed = await docker.gc({ exceptRunId: 'run1' }) // spare run1, remove every other babystack container
```

`gc` reaps every babystack-labelled container except the run you name, including another suite's live
container. It is safe to call by hand but is not run automatically at startup for exactly that reason.

**3. Testing against a fake (no Docker).**

```ts
import { DockerBackend } from '@babystack/docker'
import type { CommandRunner } from '@babystack/core'

const calls: (readonly string[])[] = []
const runner: CommandRunner = {
  async run(argv) {
    calls.push(argv)
    return { code: 0, stdout: 'abc123\n', stderr: '' }
  },
}
// pass `runner` and a fake `clock` to `new DockerBackend({ runner, clock })`, then assert on `calls`
```

## Public surface

| Export                        | Kind     | Notes                                                                                                                 |
| ----------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------- |
| `DockerBackend`               | class    | See the method table above.                                                                                           |
| `NodeCommandRunner`           | class    | Spawns argv directly (no shell, so a stray `;` is inert). The child gets **only** the env you pass: empty by default. |
| `SystemClock`                 | class    | Real wall clock (`now()` ISO string, `sleep(ms)`).                                                                    |
| `dockerEnvAllowlist(source?)` | function | The minimal env `docker` needs; see below.                                                                            |
| `OWNER_LABEL`, `RUN_LABEL`    | const    | `'babystack'` and `'babystack.run'`.                                                                                  |
| `DockerBackendDeps`           | type     | `{ runner, clock, dockerEnv? }`.                                                                                      |
| `ProvisionContainerOptions`   | type     | `{ image, containerPort, env?, labels?, runId? }`.                                                                    |
| `Container`                   | type     | `{ id, host, port }`.                                                                                                 |
| `WaitReadyOptions`            | type     | `{ timeoutMs?, intervalMs?, env? }`.                                                                                  |
| `GcOptions`                   | type     | `{ exceptRunId? }`.                                                                                                   |

The authoritative list is the
[API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md#8-babystackdocker).

## Environment variables

`DockerBackend` runs `docker` with the **minimal** environment from `dockerEnvAllowlist()`, never your whole
shell environment. The allowlist copies these variables from the calling process, when they are set, and
nothing else:

| Variable                                         | Why it is passed                                |
| ------------------------------------------------ | ----------------------------------------------- |
| `PATH`, `HOME`                                   | so the `docker` binary and its config are found |
| `DOCKER_HOST`, `DOCKER_CONTEXT`, `DOCKER_CONFIG` | so your chosen daemon, context and config apply |
| `DOCKER_TLS_VERIFY`, `DOCKER_CERT_PATH`          | so a TLS-secured remote daemon keeps working    |

No application or database secret crosses this boundary. Pass a custom `dockerEnv` in `DockerBackendDeps`
to replace the allowlist.

## Errors

| Code                 | Raised by               | What you see                                                                                                                                                                               |
| -------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PROVISION_FAILED`   | `provision`             | `docker run failed: <stderr>` (for example an image that cannot be pulled).                                                                                                                |
| `PROVISION_FAILED`   | `hostPort`, `provision` | `docker port failed: <stderr>`, or `could not parse host port from "<output>"`. `provision` disposes the container it just started before rethrowing.                                      |
| `PROVISION_FAILED`   | `inspectEnv`            | `docker inspect failed for <id>: <stderr>`, or `docker inspect returned unparseable env for <id>` (the raw payload is deliberately kept out of the message because it holds the password). |
| `DOCKER_UNAVAILABLE` | `find`, `gc`            | `docker ps failed: <stderr>`. A failure is never reported as an empty list, so it cannot be mistaken for "nothing running" (or, in `gc`, "nothing to remove").                             |
| `WAIT_READY_TIMEOUT` | `waitReady`             | `container <id> not ready after <timeoutMs>ms`.                                                                                                                                            |
| `DISPOSE_FAILED`     | `dispose`               | `docker rm failed for <id>: <stderr>`. "No such container" is not an error.                                                                                                                |
| `DISPOSE_FAILED`     | `gc`                    | `docker rm failed for N container(s): <ids>; removed M: <ids>; first error: <stderr>`. Every id is tried first.                                                                            |

`isAvailable` never throws on a Docker failure: it returns `false`. `find` and `gc` throw
`DOCKER_UNAVAILABLE` (above). `NodeCommandRunner.run` rejects with a plain `Error` for an empty argv, and with
the underlying spawn error (for example `ENOENT` when `docker` is not on `PATH`). `@babystack/runtime` also
raises `DOCKER_UNAVAILABLE` itself, before any work, when `isAvailable` is false.

## Design notes

- **Never emulate.** This orchestrates the real `docker` CLI; it never reimplements Docker or any engine.
- **No shell.** Commands are argv arrays, so an argument cannot inject a second command.
- **Credential boundary.** The runner's child environment is empty unless you pass one; secrets for a probe
  or exec go by variable name so they never appear in a process listing.

## Tests

- `pnpm test` runs the Docker-free unit tests (fake `CommandRunner` and `FakeClock`).
- `pnpm test:integration` runs the real-Docker tests and needs a reachable engine. Set
  `BABYSTACK_DOCKER_IT=1` locally (it is on automatically in CI via `CI=true`).

## Related documents

- [`@babystack/mysql`](https://github.com/babystack/babystack/blob/main/packages/mysql/README.md): the adapter that drives this package.
- [API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md)
- [Architecture guide](https://github.com/babystack/babystack/blob/main/docs/guide/architecture.md#4-core-the-seam-vs-docker-the-muscle)
- [Root README](https://github.com/babystack/babystack/blob/main/README.md)

Licensed **Apache-2.0**.
