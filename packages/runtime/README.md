# @babystack/runtime

The shared **session and lifecycle layer** for [babystack](https://github.com/babystack/babystack). Both
`@babystack/vitest` and `@babystack/cli` build on it, so they share one config resolver and there is no
dependency between them.

It turns your `babystack.config.ts` into a provisioned, seeded stack: it loads and validates the config,
builds the MySQL adapter, provisions and seeds, decides whether a cached baseline can be reused, hands out
per-worker connection env, and implements the `wake` / `sleep` / `findRunning` session commands the `baby`
CLI is made of.

This is an internal building block. You install `@babystack/vitest` (the test wedge) or `babystack` (the
CLI), not this package directly.

## Table of contents

- [What it does](#what-it-does)
- [How the pieces connect](#how-the-pieces-connect)
- [What it stores and where](#what-it-stores-and-where)
- [Baseline reuse and invalidation](#baseline-reuse-and-invalidation)
- [Worked examples](#worked-examples)
- [Public surface](#public-surface)
- [Environment variables](#environment-variables)
- [Errors](#errors)
- [Related documents](#related-documents)

## What it does

Two paths, one per consumer:

| Path                          | Entry points                                            | Used by             | Behaviour                                                                                                                                                                  |
| ----------------------------- | ------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Test run** (cold, then hot) | `provisionStack`, then `leaseEnv` per worker file       | `@babystack/vitest` | Provisions one container and builds the baseline **every run** (no cross-run reuse), then each worker opens its own fresh database. The container is disposed at teardown. |
| **Session** (persistent)      | `wake`, `findRunning`, `ensureEnv`, `leaseEnv`, `sleep` | `@babystack/cli`    | `wake` leaves a detached container running and records the baseline; later commands rediscover it by label, so the container outlives the process that started it.         |

Helpers both paths share: `loadConfig`, `resolveMysqlService`, `toProvisionSpec`, `toSeedSpec`,
`buildEnvAllowlist`, `createMysqlAdapter`, `projectId`.

`leaseEnv` is **destructive** by design (it drops and reloads the key's database; `baby reset` uses it).
`ensureEnv` is **non-destructive** (creates the database only if it is missing; `baby home` uses it).

## How the pieces connect

```
 vitest globalSetup ──► provisionStack ──┐
 vitest setupFiles ───► leaseEnv ────────┤
                                         ├──► createMysqlAdapter ──► MysqlAdapter ──► DockerBackend ──► docker CLI
 baby wake ───────────► wake  ───────────┤        (core + mysql + docker wired together here)
 baby home ───────────► findRunning, ensureEnv
 baby reset ──────────► findRunning, leaseEnv
 baby sleep ──────────► sleep ───────────┘

 config:  loadConfig ─► defineConfig checks ─► resolveMysqlService ─► toProvisionSpec / toSeedSpec
 reuse:   resolveInvalidation (hash of inputs) ─► shouldReuseBaseline (compare with baseline.json)
```

`wake` is split in two so the decision logic is testable without Docker: `wake` is the imperative shell
(load config, Docker preflight, compute the hash) and `wakeWith` is the orchestration over an injected
`SessionEngine`.

## What it stores and where

Everything is under `.babystack/` in the directory you run from (relative paths resolve against the process
working directory). **Add `.babystack/` to your `.gitignore`.** The dump is plaintext SQL of your seeded
data and is a machine-local cache.

```
.babystack/cache/
  runs/<runId>/baselines/<service>/dump.sql                 test-run path; <runId> is "bs_" + 12 hex, new each run
  projects/<projectId>/baselines/<service>/dump.sql         session path; the baseline dump (plaintext SQL)
  projects/<projectId>/baselines/<service>/baseline.json    session path; metadata sidecar, no secrets
```

- `<projectId>` is the first 12 hex characters of the sha256 of the **absolute config path**. Two configs
  in one directory therefore never share a baseline, and running `baby` from a different directory looks
  like a different project (point `BABYSTACK_CONFIG` at the config to avoid that).
- `baseline.json` holds `{ service, ref, checksum, createdAt, bytes, invalidation }`: enough to reload and
  integrity-check the baseline without re-running your seed. It holds no secrets.
- Per-run directories (`runs/<runId>`) hold the test path's plaintext seed dump. `provisionStack` returns
  `removeRunCache()`, bound to exactly the directory it created; the caller invokes it when the run ends (the
  Vitest `globalSetup` does). `provisionStack` removes the directory itself if provisioning fails. At its
  start it also sweeps `runs/`: it removes a directory only if its name is a run id (`bs_` and 12 hex
  digits), it is a real directory (not a symlink), it is more than 24 hours old, and no running container
  carries that run's `babystack.run` label. A watch-mode session re-reads its dump while its container lives,
  so a live run is never touched; if Docker cannot be reached the directory is kept. The sweep never fails the
  run.
- **Docker labels are the source of truth for a running stack, and there is no state file.** The session
  path stamps `babystack=1` and `babystack.project=<projectId>` on its container and rediscovers it with
  `docker ps` filtered by those labels. The test-run path stamps `babystack.run=<runId>`.
- The minted password is never written down; it is read back from the container with `docker inspect`.

## Baseline reuse and invalidation

The session path reuses a cached baseline only when all of these hold:

1. the container is up **and** accepts connections (an unready or wedged one is disposed and replaced);
2. `baseline.json` exists and its `invalidation` equals the freshly computed hash;
3. no opt-out is in force (`baby wake --rebuild`, or `BABYSTACK_NO_CACHE` set to a truthy value);
4. the service either has no `baseline.build` commands, or declares `baseline.invalidateWhenChanged` globs.

Rule 4 exists because without watched globs babystack cannot see an edited migration or seed, so reusing
would risk serving stale seed. With build commands and no globs, every `wake` rebuilds. `baby doctor` warns
about this configuration.

The hash covers: the config file text, the build commands, the engine image, the baseline format version,
and the contents of every file matched by `invalidateWhenChanged` (globs are resolved relative to the config
file's directory, dotfiles included, and paths are hashed relative so the hash is stable across machines).

When inputs changed, `wake` does not patch the old container. It disposes the whole container and
provisions a fresh one (current image, new baseline, no leftover per-key databases), so the host port, and
therefore the `baby home` URL, can change: re-run `baby home` after an input change. `findRunning` reports
`stale: true` when the inputs changed since the baseline was built, and `home` / `reset` show a warning.

The baseline sidecar (`.babystack/cache/projects/<id>/baselines/<service>/baseline.json`) is validated when
read, not trusted: it must be valid JSON with every field of a `Baseline` in the right type, a
`sha256:<hex>` checksum, the service's own name, and a `ref` equal to exactly the dump path the MySQL adapter
writes for that service (`<cache folder>/baselines/<service>/dump.sql`). Fields it does not know are dropped.
A sidecar that fails any of these is `BASELINE_CORRUPT`: `wake` treats it like a changed input (disposes the
container and rebuilds), while `findRunning` throws it, so `home` / `reset` report the corruption instead of
"nothing is awake". A sidecar that cannot be read at all (a permissions problem, say) throws the same code
with a message that says so and does not advise a rebuild. Sidecars written by 0.1.0 have the same format and
path, so they pass these checks unchanged.

## Worked examples

Status: **implemented**.

**1. Programmatic cold path (what the Vitest `globalSetup` does).**

```ts
import { provisionStack, leaseEnv } from '@babystack/runtime'

const { stack, cleanup, removeRunCache } = await provisionStack() // loads ./babystack.config.ts, or $BABYSTACK_CONFIG
// hand { instance, baseline } to a worker, which then does:
const env = await leaseEnv(stack.instance, stack.baseline, '1') // fresh database for key "1"
console.log(env.DATABASE_URL)
if (cleanup !== 'keep') await stack.dispose()
await removeRunCache() // the seed dump has no use after the run
```

**2. Session path (what the CLI does).**

```ts
import { wake, findRunning, ensureEnv, sleep } from '@babystack/runtime'

const { instance, alreadyRunning } = await wake() // detached container, left running
const running = await findRunning() // a later process rediscovers it by label
if (running) {
  const env = await ensureEnv(running.instance, running.baseline, 'agent') // does not wipe existing work
  console.log(env.DATABASE_URL, running.stale)
}
await sleep() // → 1 (containers disposed), or 0 if nothing was awake
```

**3. Forcing a rebuild.**

```ts
await wake(undefined, undefined, { rebuild: true }) // same as `baby wake --rebuild`
```

## Public surface

The complete table is in the
[API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md#6-babystackruntime).
Summary:

- Config: `loadConfig`, `resolveMysqlService`, `toProvisionSpec`, `toSeedSpec`, `buildEnvAllowlist`.
- Test-run path: `provisionStack`, `leaseEnv`, `createMysqlAdapter`.
- Session path: `wake`, `wakeWith`, `findRunning`, `sleep`, `ensureEnv`, `projectId`.
- Reuse: `resolveInvalidation`, `shouldReuseBaseline`, `cacheDisabled`.
- Types: `AdapterOptions`, `WakeOptions`, `WokenStack`, `CleanupMode`, `SessionEngine`, `WakeDeps`.

`buildEnvAllowlist` is the credential boundary for seed commands: only `PATH`, `HOME`, `LANG`, `LC_ALL`
and `TMPDIR` are copied from your environment into a `baseline.build` command, plus the minted connection
variables for the throwaway build database. No other variable from your shell reaches a seed command.

## Environment variables

| Variable             | Read by                                          | Effect                                                                                         |
| -------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `BABYSTACK_CONFIG`   | `loadConfig`, `projectId`, `resolveInvalidation` | Path to the config file when none is passed. Default `./babystack.config.ts`.                  |
| `BABYSTACK_NO_CACHE` | `cacheDisabled`, used by `wake`                  | Any value other than unset, `''`, `0` or `false` (case-insensitive) forces a baseline rebuild. |

(`@babystack/docker` separately reads `PATH`, `HOME` and the `DOCKER_*` variables for the `docker` CLI; see
its README.)

## Errors

| Code                                                                                                                    | Raised by                                                      | What you see                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CONFIG_NOT_FOUND`                                                                                                      | `loadConfig` (every entry point that loads it)                 | `No babystack config at <absolute path>. …` The file does not exist; run from the folder holding `babystack.config.ts`, or set `BABYSTACK_CONFIG` or pass the path.                                                                                                                                                                                                                                 |
| `CONFIG_INVALID`                                                                                                        | `loadConfig`                                                   | `<absolute path> must default-export defineConfig({ ... }).` Also any `defineConfig` error, because `loadConfig` re-runs the same checks.                                                                                                                                                                                                                                                           |
| `CONFIG_INVALID`                                                                                                        | `resolveMysqlService` (every entry point)                      | `Exactly one service is supported; got N.` when there are zero or several services.                                                                                                                                                                                                                                                                                                                 |
| `CONFIG_INVALID`                                                                                                        | `resolveMysqlService`                                          | `Only the 'mysql' engine is supported; service "<name>" is '<engine>'.`                                                                                                                                                                                                                                                                                                                             |
| `CONFIG_INVALID`                                                                                                        | `resolveInvalidation` (`wake`, `findRunning`)                  | `cannot read the config file <path> to compute the baseline invalidation hash: <reason>.` The file exists but cannot be read. The same code, naming the file and the OS error code, is thrown for a watched `invalidateWhenChanged` file that cannot be read (a file that vanishes mid-run is left out instead). A missing file is not an error: a config passed in code hashes the service itself. |
| `BASELINE_CORRUPT`                                                                                                      | `findRunning` (and `wake`, which rebuilds instead of throwing) | `baseline sidecar <path> is unusable (<why>) — run "baby wake --rebuild" to rebuild it.` for invalid JSON, a wrong shape or a wrong `ref`; `baseline sidecar <path> could not be read (<OS code>); check its permissions.` when it cannot be read.                                                                                                                                                  |
| `DOCKER_UNAVAILABLE`                                                                                                    | `provisionStack`, `wake`, `findRunning`, `sleep`               | ``Docker engine is not reachable — is it running? Check with `docker info`.``                                                                                                                                                                                                                                                                                                                       |
| `PROVISION_FAILED`, `WAIT_READY_TIMEOUT`, `BASELINE_BUILD_FAILED`, `BASELINE_CORRUPT`, `LEASE_FAILED`, `DISPOSE_FAILED` | passed through from the adapter                                | See [`@babystack/mysql`](https://github.com/babystack/babystack/blob/main/packages/mysql/README.md#errors) and [`@babystack/docker`](https://github.com/babystack/babystack/blob/main/packages/docker/README.md#errors).                                                                                                                                                                            |

`loadConfig` also fails with the underlying error when the config file exists but throws while loading (for
example because it imports a module that is missing); that is not reported as `CONFIG_NOT_FOUND`. `wake` disposes a container it just provisioned if waiting or seeding fails, so a failed `wake`
leaves nothing running. The CLI prints these as `baby: <CODE>: <message>` (or
`{"ok":false,"code":"<CODE>","error":"<message>"}` with `--json`) and exits 1.

## Related documents

- [`@babystack/cli`](https://github.com/babystack/babystack/blob/main/packages/cli/README.md) and [`@babystack/vitest`](https://github.com/babystack/babystack/blob/main/packages/vitest/README.md): the two consumers.
- [API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md)
- [Architecture guide](https://github.com/babystack/babystack/blob/main/docs/guide/architecture.md)
- [Root README](https://github.com/babystack/babystack/blob/main/README.md)

Licensed **Apache-2.0**.
