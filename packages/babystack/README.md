# babystack

**Real MySQL, fresh every run — a local baby of your production stack.**

Every test run and every AI-agent session gets its own private, seeded, disposable copy of the **real**
services your app uses — spun up in Docker, injected as env vars, thrown away after. No shared dev DB, no
mocks, no lifecycle code in your tests.

This is the **flagship package**. It is a thin front door: it re-exports the public API of `@babystack/core`
(`defineConfig` and the config types) and ships the **`baby`** CLI. The implementation lives in the scoped
packages. For the Vitest test wedge you install `@babystack/vitest` instead (or as well).

> **Pre-alpha.** Today babystack implements exactly one engine — **real MySQL** — delivered through Vitest
> and the `baby` CLI. Other engines (Postgres next, then Redis, S3/MinIO, the AWS tail via LocalStack) are
> planned, not built.

## Table of contents

- [Install](#install)
- [What it does](#what-it-does)
- [How the pieces connect](#how-the-pieces-connect)
- [What it stores and where](#what-it-stores-and-where)
- [The `baby` CLI](#the-baby-cli)
- [The config](#the-config)
- [Public surface](#public-surface)
- [Errors](#errors)
- [Learn more](#learn-more)

## Install

```bash
# the CLI (operator + AI-agent surface):
pnpm add -D babystack     # gives you the `baby` command

# the Vitest wedge (fresh, seeded, isolated real MySQL for your tests):
pnpm add -D @babystack/vitest     # one package; it pulls the engine transitively
```

Requires Node 22 or newer and a running Docker engine.

## What it does

- **`baby` bin** (`bin/baby.js`): calls `run(process.argv.slice(2))` from `@babystack/cli`, prints the
  result and exits with its code.
- **API re-export:** `export * from '@babystack/core'`, so `import { defineConfig } from 'babystack'` works
  for CLI and agent users.
- **`babystack/package.json`** is exported as a subpath, so tools can read the package version.

## How the pieces connect

```
 you ──► baby <command> ──► babystack (bin/baby.js)
                                 │
                                 ├─► @babystack/cli ──► @babystack/runtime ──► @babystack/mysql ──► @babystack/docker ──► docker
                                 └─► @babystack/core     (re-exported: defineConfig, types)

 tests ─► @babystack/vitest ─► @babystack/runtime ─► (same engine stack)
```

## What it stores and where

The package itself stores nothing. The `baby` commands it ships keep one thing on disk, under the directory
you run them from:

```
.babystack/cache/projects/<projectId>/baselines/<service>/dump.sql       baseline dump, plaintext SQL of your seed data
.babystack/cache/projects/<projectId>/baselines/<service>/baseline.json  baseline metadata, no secrets
```

**Add `.babystack/` to your `.gitignore`.** A running stack is tracked only by Docker labels on its
container; there is no state file, daemon or lock file, and the minted database password lives only in the
container's environment. Details: the
[`@babystack/cli` README](https://github.com/babystack/babystack/blob/main/packages/cli/README.md#what-it-stores-and-where).

## The `baby` CLI

```bash
baby doctor     # preflight: Node, a reachable Docker engine, your config
baby wake       # provision + seed a real MySQL and leave it running (--rebuild forces a fresh baseline)
eval "$(baby home)"   # export a DATABASE_URL for the running stack
baby reset      # reload a pristine DB from the baseline (the agent's undo)
baby sleep      # dispose this project's stack
```

Every command accepts `--json`. An AI coding agent gets a real, disposable backend for a session and can
`baby reset` between attempts, without touching your real dev or prod services. The full command reference,
output shapes and exit codes are in the
[`@babystack/cli` README](https://github.com/babystack/babystack/blob/main/packages/cli/README.md) and the
[API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md#10-the-baby-cli).

## The config

Status: **implemented**.

```ts
// babystack.config.ts
import { defineConfig } from 'babystack' // (or '@babystack/core')

export default defineConfig({
  services: {
    db: {
      engine: 'mysql',
      image: 'mysql:8.4',
      baseline: {
        build: ['pnpm db:migrate', 'pnpm db:seed'],
        invalidateWhenChanged: ['db/**'],
      },
    },
  },
})
```

Exactly one service is supported today, and its engine must be `mysql`. Declare `invalidateWhenChanged`
globs so `baby wake` can reuse the baseline across runs; without them it rebuilds every time.

## Public surface

Everything exported from `@babystack/core` (see the
[core README](https://github.com/babystack/babystack/blob/main/packages/core/README.md#public-surface)),
the `baby` bin, and the `./package.json` subpath. The package has both ESM and CommonJS entry points.
The authoritative list is the
[API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md#2-babystack-flagship).

## Errors

The CLI prints errors as `baby: <CODE>: <message>` and exits 1; the codes and their meaning are listed in
the [API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md#12-error-codes).
The most common first-run ones are `DOCKER_UNAVAILABLE` (start Docker) and `CONFIG_INVALID` (a config
problem such as `Exactly one service is supported; got N.`). `baby doctor` checks both before you start.

## Learn more

- [Getting started](https://github.com/babystack/babystack/blob/main/docs/guide/getting-started.md)
- [Root README](https://github.com/babystack/babystack/blob/main/README.md) and the
  [repository](https://github.com/babystack/babystack)

Licensed **Apache-2.0**.
