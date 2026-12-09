# @babystack/cli

The `baby` command — babystack's **operator & AI-agent surface**. It hands you (or a coding agent) a real,
seeded, disposable MySQL that persists across separate shell commands, plus a one-word `reset` back to the
pristine baseline. Every command supports `--json`. Part of
[babystack](https://github.com/babystack/babystack/blob/main/README.md); full picture in the
[docs](https://github.com/babystack/babystack/tree/main/docs).

## Table of contents

- [Install](#install)
- [Commands](#commands)
- [How the pieces connect](#how-the-pieces-connect)
- [What it stores and where](#what-it-stores-and-where)
- [The agent loop](#the-agent-loop)
- [Output, `--json` and exit codes](#output---json-and-exit-codes)
- [Environment variables](#environment-variables)
- [Errors](#errors)
- [Design notes](#design-notes)
- [Tests](#tests)
- [Related documents](#related-documents)

## Install

```bash
pnpm add -D babystack    # the flagship package ships the `baby` bin and delegates to this package
```

`@babystack/cli` is the implementation of the command; you normally install `babystack`, not this package.
Requires Node 22 or newer and a running Docker engine. Write a `babystack.config.ts` first (see the
[getting-started guide](https://github.com/babystack/babystack/blob/main/docs/guide/getting-started.md)).

## Commands

| Command               | Does                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `baby doctor`         | Preflight: Docker reachable, Node ≥ 22, a valid `babystack.config.ts`, and an import-time `DATABASE_URL` scan of `src/`. |
| `baby wake` (`up`)    | Provision + seed a real MySQL and **leave it running** (detached — it outlives this command). Idempotent.                |
| `baby home` (`env`)   | Print an eval-able `DATABASE_URL` for the running stack: `eval "$(baby home)"`.                                          |
| `baby reset`          | Reload a **pristine** DB from the baseline — the agent's undo. Same URL, no container re-provision.                      |
| `baby sleep` (`down`) | Dispose this project's running stack.                                                                                    |

The container is discovered across invocations by a stable per-project label (a hash of the config path), so
`home`/`reset`/`sleep` find the exact container `wake` started — no daemon, no state file. The minted
password is recovered from `docker inspect`, never written to disk.

`--help` or `-h` anywhere (`baby wake --help` included), no command, or `help` prints the usage text and
exits 0 without running anything.

A command accepts one command word, `--json`, `--help` / `-h`, and `--rebuild` for `wake` (`up`) only.
Any other argument (a misspelled flag, `--rebuild` on another command, a second word) is refused with
`UNKNOWN_ARGUMENT` before the command runs, as are `--`, a bare `-`, the `--flag=value` form, an empty word, and the word
`help` after a command. `--help` wins over an unknown command and, with `--json`, still prints the usage text
(not JSON); there is no per-command help text.

## How the pieces connect

```
 baby <command> [--json]
   │   bin/baby.js  →  main()  →  run(argv)   (@babystack/cli; `run` returns { code, output }; `main` writes
   │                                           stdout and sets process.exitCode, never process.exit)
   ▼
 @babystack/runtime ── wake / findRunning / ensureEnv / leaseEnv / sleep, loadConfig
   ▼
 @babystack/mysql ── MysqlAdapter ──► @babystack/docker ──► docker CLI ──► ONE detached mysqld container
                                                                            label babystack.project=<hash of config path>
```

Each command is a separate process. The container is the only thing that persists between them.

## What it stores and where

| What                 | Where                                                                | Notes                                                                                              |
| -------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| The running stack    | A detached Docker container, found by label `babystack.project=<id>` | **Docker labels are the source of truth. There is no state file, no daemon, no PID or lock file.** |
| The baseline dump    | `.babystack/cache/projects/<id>/baselines/<service>/dump.sql`        | Plaintext SQL of your seeded data.                                                                 |
| The baseline sidecar | `.babystack/cache/projects/<id>/baselines/<service>/baseline.json`   | `{ service, ref, checksum, createdAt, bytes, invalidation }`. No secrets.                          |
| The minted password  | The container's environment only                                     | Read back with `docker inspect` on demand; never written to a file.                                |

`<id>` is the first 12 hex characters of the sha256 of the **absolute config path**, and `.babystack/` is
relative to the directory you run `baby` from. **Add `.babystack/` to your `.gitignore`**: it is a
machine-local cache and the dump holds your seed data. `baby sleep` removes the container but leaves the
cache, so the next `baby wake` can reuse the baseline when your inputs have not changed.

> Run `baby` from your **project root** (where `babystack.config.ts` lives), or point `$BABYSTACK_CONFIG` at
> it: the project label and the cache dir are both derived from the config path, so a different cwd looks
> like a different project.

## The agent loop

The reason the CLI exists: an AI coding agent can experiment against a **real** backend and undo its mess
between attempts, without re-seeding from scratch.

```sh
baby wake                     # once per session: a real, seeded MySQL, left running
eval "$(baby home)"           # export DATABASE_URL for this shell

# ── the agent's attempt loop ──────────────────────────────────
#   run the app / migration / query against $DATABASE_URL
#   inspect the result
baby reset                    # wipe back to the pristine baseline, same URL — try again
#   … repeat until it gets it right …
# ──────────────────────────────────────────────────────────────

baby sleep                    # done: dispose the container
```

Concretely, seed one row, let the agent scribble, then `reset`:

```sh
$ baby wake
baby: awake — real MySQL on 127.0.0.1:54903. Run `baby home` for a connection URL.

$ eval "$(baby home)"
$ mysql "$DATABASE_URL" -e "INSERT INTO widgets (id, name) VALUES (99, 'oops')"

$ baby reset
baby: reset — the database is back to the pristine baseline.

$ mysql "$DATABASE_URL" -e "SELECT id FROM widgets"   # → only the seeded rows; id 99 is gone
```

Scripted / CI form (machine-readable):

```sh
baby wake --json                                  # {"ok":true,"alreadyRunning":false,"container":"…","host":"127.0.0.1","port":…}
export DATABASE_URL=$(baby home --json | jq -r '.env.DATABASE_URL')
# … agent attempt …
baby reset --json                                 # {"ok":true,"reset":true}
baby sleep --json                                 # {"ok":true,"disposed":1}
```

`home` and `reset` exit non-zero with ``nothing is awake — run `baby wake` first`` when no container is up, so
a script can branch on it. `sleep` with nothing awake is not an error: it exits 0 and reports `"disposed":0`.

## Output, `--json` and exit codes

| Command       | Human output (stdout)                                                                    | `--json` output                                                                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `baby doctor` | a check list (`✔` ok, `⚠` warning, `✗` failure) and `all good.` or `some checks failed.` | `{"ok":…,"checks":[{"name","ok","detail","warn"?}]}` with checks `node`, `docker`, `config`, `cache`, `env-read`; on a failing check also `code` and `error` |
| `baby wake`   | `baby: awake — real MySQL on <host>:<port>. …` or `baby: already awake — …`              | `{"ok":true,"alreadyRunning":…,"container":"<id>","host":"127.0.0.1","port":…}`                                                                              |
| `baby home`   | `export NAME='value'` lines for `DATABASE_URL` and `MYSQL_*`, ready for `eval`           | `{"ok":true,"env":{…}}`, plus `"stale":true,"warning":"…"` when seed inputs changed                                                                          |
| `baby reset`  | `baby: reset — the database is back to the pristine baseline.`                           | `{"ok":true,"reset":true}`, plus `stale` and `warning` when seed inputs changed                                                                              |
| `baby sleep`  | `baby: asleep — container disposed.` or `baby: nothing was awake.`                       | `{"ok":true,"disposed":<0 or 1>}`                                                                                                                            |

**Exit codes:** `0` success (including usage text and `sleep` with nothing awake) · `1` any error, `baby doctor`
with a failing check (warnings do not fail it), `home` / `reset` when nothing is awake, or an unknown command
or argument (the human output also prints the usage text). The `baby` bin sets `process.exitCode` instead of
calling `process.exit`, so a large piped output is written in full before the process ends, and an `EPIPE` on
stdout (a reader such as `head` closed early) is ignored. If `run` itself rejected, `main` prints
`baby: <message>` to stderr and exits 1. Errors print `baby: <CODE>: <message>` (a `BabystackError`) or
`baby: <message>`.

With `--json` every failure prints `{"ok":false,"code":"<CODE>","error":"<message>"}`, and `code` and `error`
are always present; `error` is the message without the code prefix. `code` is a `BabystackError` code, or one
of these CLI-only values:

| `code`             | When                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| `NOT_AWAKE`        | `home` / `reset` find nothing running (human output `baby: <message>`, no code).                    |
| `CHECKS_FAILED`    | `baby doctor` has a failing check; `error` names the failed checks and `checks` is kept alongside.  |
| `UNKNOWN_COMMAND`  | The command does not exist; `error` is `unknown command "<x>"`, with no usage text in the JSON.     |
| `UNKNOWN_ARGUMENT` | A flag or word the command does not accept; `error` is `unknown argument "<x>" for baby <command>`. |
| `UNEXPECTED`       | The failure is not a `BabystackError`; `error` is its message.                                      |

Branch on `code`, never on `error`.

A stale warning means a migration, seed, image or config input changed after `baby wake` built the
baseline: `home` and `reset` cannot rebuild, so run `baby wake` to rebuild (it replaces the container, so
run `baby home` again afterwards, as the port may change). `--rebuild` on `wake` forces this even when
nothing changed.

## Environment variables

| Variable                                                                                  | Effect                                                                                       |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `BABYSTACK_CONFIG`                                                                        | Path to the config file. Default `./babystack.config.ts` in the current directory.           |
| `BABYSTACK_NO_CACHE`                                                                      | Any value other than unset, `''`, `0` or `false` forces `baby wake` to rebuild the baseline. |
| `DOCKER_HOST`, `DOCKER_CONTEXT`, `DOCKER_CONFIG`, `DOCKER_TLS_VERIFY`, `DOCKER_CERT_PATH` | Passed through to the `docker` CLI, along with `PATH` and `HOME`.                            |

`baby home` prints (and `--json` returns) `DATABASE_URL`, `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`,
`MYSQL_PASSWORD` and `MYSQL_DATABASE`.

## Errors

| Message you see                                                            | Code / source                 | Meaning and fix                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ``nothing is awake — run `baby wake` first``                               | `NOT_AWAKE` (`--json`)        | `home` / `reset` found no running container for this config path. Run `baby wake`, or run `baby` from the project root.                                                                                                              |
| `baby: unknown command "<x>"` + usage                                      | `UNKNOWN_COMMAND` (`--json`)  | Not one of `doctor`, `wake`, `home`, `reset`, `sleep` or the aliases `up`, `down`, `env`.                                                                                                                                            |
| `baby: unknown argument "<x>" for baby <command>` + usage                  | `UNKNOWN_ARGUMENT` (`--json`) | The command does not take that flag or word (`--rebuild` is for `wake` / `up` only). Fix the spelling or drop it.                                                                                                                    |
| `DOCKER_UNAVAILABLE: Docker engine is not reachable — …`                   | `DOCKER_UNAVAILABLE`          | Start Docker, check `docker info`.                                                                                                                                                                                                   |
| `CONFIG_NOT_FOUND: No babystack config at <path>. …`                       | `CONFIG_NOT_FOUND`            | `babystack.config.ts` does not exist at that path. Run `baby` from the folder that holds it, or set `BABYSTACK_CONFIG`.                                                                                                              |
| `CONFIG_INVALID: …`                                                        | `CONFIG_INVALID`              | No default export, bad service name, unknown engine, `Exactly one service is supported; got N.`, or `Only the 'mysql' engine is supported; service "<name>" is '<engine>'.`                                                          |
| `BASELINE_BUILD_FAILED: seed command failed (<command>): …`                | `BASELINE_BUILD_FAILED`       | One of your `baseline.build` commands failed during `wake`. The partly-built container is removed.                                                                                                                                   |
| `BASELINE_CORRUPT: baseline at <path> failed its integrity check …`        | `BASELINE_CORRUPT`            | The cached dump no longer matches its checksum. Run `baby wake --rebuild`.                                                                                                                                                           |
| `baby: <message>` / `"code":"UNEXPECTED"`                                  | `UNEXPECTED` (`--json`)       | A failure that is not a `BabystackError`; `error` carries the original message.                                                                                                                                                      |
| `PROVISION_FAILED`, `WAIT_READY_TIMEOUT`, `LEASE_FAILED`, `DISPOSE_FAILED` | from the adapter              | See the [`@babystack/mysql`](https://github.com/babystack/babystack/blob/main/packages/mysql/README.md#errors) and [`@babystack/docker`](https://github.com/babystack/babystack/blob/main/packages/docker/README.md#errors) READMEs. |

`baby doctor` reports problems as check lines instead of throwing. Its `env-read` check is a warning (the
`ENV_READ_TOO_EARLY` heuristic): it flags a module-level `DATABASE_URL` read in `src/` that would run before
the URL exists. Its `cache` check warns when `baseline.build` is set but `invalidateWhenChanged` is empty,
which makes every `wake` rebuild.

## Design notes

- **Docker _is_ the state.** No lifecycle daemon and no PID/lock file: `wake` starts a detached container,
  later commands rediscover it by label. Nothing to leak, nothing to clean up but the container itself.
- **`reset` == re-lease.** It drops + recreates the single project database and reloads the baseline — the
  same fast path a Vitest worker takes per file. The DB name is stable, so your `DATABASE_URL` survives the
  reset; call `home` once and `reset` as often as you like.
- **The credential boundary holds.** The password is minted per container and read back from `docker
inspect` on demand; it never touches a file. No app/DB secret from your ambient env crosses into a seed
  command.

## Tests

- `pnpm test` — Docker-free unit tests (help, aliases, unknown command and argument, `main`, the `readsEnvTooEarly` heuristic).
- `pnpm test:integration` — the real cross-invocation flow (`wake → home → reset → sleep`) against a live
  MySQL; needs a reachable Docker engine. Set `BABYSTACK_DOCKER_IT=1` locally (auto-on in CI via `CI=true`).

## Related documents

- [Getting started](https://github.com/babystack/babystack/blob/main/docs/guide/getting-started.md)
- [API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md#10-the-baby-cli): every command, flag and exit behaviour.
- [`@babystack/runtime`](https://github.com/babystack/babystack/blob/main/packages/runtime/README.md): the session layer this command wraps.
- [Root README](https://github.com/babystack/babystack/blob/main/README.md)

Licensed **Apache-2.0**.
