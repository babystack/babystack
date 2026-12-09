# @babystack/core

The **pure core** of [babystack](https://github.com/babystack/babystack): real, fresh, seeded, disposable
backing services for tests and AI agents.

This package defines the vocabulary every other babystack package speaks. It holds the config surface
(`defineConfig`), the `EngineAdapter` seam that each engine implements, the lifecycle orchestrator
(`createStack`), the lease `Pool`, the injected `Clock` and `CommandRunner` ports, the baseline invalidation
hash, and secret redaction. It is **pure**: it has no Docker SDK, no engine adapter and no raw I/O (a
dependency and lint rule enforces this), so it is deterministic, safe to import anywhere, and unit-testable
without Docker.

Most users only ever import `defineConfig` from it (or from `babystack` / `@babystack/vitest`, which
re-export it).

## Table of contents

- [What it does](#what-it-does)
- [How the pieces connect](#how-the-pieces-connect)
- [What it stores and where](#what-it-stores-and-where)
- [Worked examples](#worked-examples)
- [Public surface](#public-surface)
- [Errors](#errors)
- [Related documents](#related-documents)

## What it does

| Piece                            | Purpose                                                                                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `defineConfig(config)`           | Identity helper that types `babystack.config.ts` and validates it: at least one service, service names of letters/digits/underscores (1-32 chars), a known engine. |
| `EngineAdapter` (type)           | The seam. An engine implements `provision`, `waitReady`, `buildBaseline`, `openLease`, `closeLease`, `env`, `dispose` and `logs`.                                  |
| `createStack(deps, spec, seed)`  | Runs the cold path once: provision, wait ready, build the baseline, wrap them in a `Pool`. Disposes the instance itself if setup fails part-way.                   |
| `createPool(adapter, ...)`       | Single-process lease tracker: `acquire(key)`, `release(key)`, `releaseAll()`.                                                                                      |
| `Clock`, `CommandRunner`         | The only two channels to time and to the outside world. Real versions live in `@babystack/docker`; tests pass fakes.                                               |
| `computeInvalidationHash`        | Hashes config text, build commands, engine image, baseline format version and the contents of watched files, so a changed input forces a rebuild.                  |
| `redactSecrets(text, literals?)` | Best-effort scrubbing of URL credentials, `key=value` secrets, AWS key ids, bearer tokens, JWTs and provider tokens before text reaches an error or a log.         |
| `isBabystackError(value)`        | True for a `BabystackError`, including one built by a second installed copy of this package (where `instanceof` is false). Reads a brand and never throws.         |

The package implements **no engine**. Only the MySQL adapter (`@babystack/mysql`) exists today; the config
types also name `redis`, `minio`, `dynamodb-local`, `elasticmq` and `localstack`, but those are typed only
and are rejected at run time (see [Errors](#errors)).

## How the pieces connect

```
 consumers (they call core)              core (this package, pure)                 adapters (they implement core)
 ───────────────────────────             ─────────────────────────────             ──────────────────────────────
 @babystack/vitest ─┐                    defineConfig  (validate config)
 @babystack/cli ────┼─► @babystack/      createStack ──► EngineAdapter  ◄───────── @babystack/mysql
                    │   runtime ───────►    │  provision                               │
                    │                       │  waitReady                               │ drives
                    │                       │  buildBaseline                           ▼
                    │                    createPool                             @babystack/docker
                    │                       │  acquire/release                   (implements Clock and
                    │                       ▼  → openLease/closeLease             CommandRunner ports)
                    │                    Lease { instance, database, url }
                    │                    computeInvalidationHash   redactSecrets
```

The lifecycle every engine follows:

```
provision → waitReady → buildBaseline → ( openLease / closeLease )* → dispose
```

Dependencies point one way: adapters and consumers import core; core never imports them.

## What it stores and where

Nothing. Core reads no files, writes no files, starts no processes and keeps no state outside the objects
you hold (`Stack`, `Pool`). The types it defines describe what other packages store:

- `Baseline` is the record of a built baseline: `service`, `ref` (path of the dump), `checksum` (sha256),
  `createdAt`, optional `bytes` and `invalidation` (the hash described above).
- `Lease` is `{ instance, database, url }`. The URL carries a disposable, minted password, never a real
  credential.

The MySQL adapter writes the baseline files; see
[`@babystack/mysql`](https://github.com/babystack/babystack/blob/main/packages/mysql/README.md#what-it-stores-and-where).

## Worked examples

Status of every example below: **implemented** (it runs against the published package).

**1. A config file.**

```ts
// babystack.config.ts
import { defineConfig } from '@babystack/core'

export default defineConfig({
  services: {
    db: {
      engine: 'mysql',
      image: 'mysql:8.4',
      baseline: {
        build: ['pnpm db:migrate', 'pnpm db:seed'],
        invalidateWhenChanged: ['db/**/*.sql', 'db/**/*.mjs'],
      },
    },
  },
})
```

**2. Driving the lifecycle with a fake adapter (no Docker).** `createStack` only talks to the adapter you
inject, which is how the core is unit-tested.

```ts
import { createStack, type EngineAdapter } from '@babystack/core'

declare const adapter: EngineAdapter // your fake, or MysqlAdapter from @babystack/mysql

const stack = await createStack(
  { adapter },
  { service: 'db', engine: 'mysql' },
  { commands: ['pnpm db:migrate', 'pnpm db:seed'], env: { PATH: process.env.PATH ?? '' } },
)
const lease = await stack.pool.acquire('worker1') // a fresh database from the baseline
await stack.pool.release('worker1')
await stack.dispose() // releases every lease, then disposes the instance; a second call is a no-op
```

**3. Redacting a secret out of an error message.**

```ts
import { redactSecrets } from '@babystack/core'

redactSecrets('connect failed: mysql://root:hunter2@127.0.0.1:3306/db')
// → 'connect failed: mysql://root:***@127.0.0.1:3306/db'
```

Redaction is defence in depth, not a guarantee: a secret in a shape it does not know can slip through.
Pass known literals (for example the minted password) as the second argument to redact them exactly.

## Public surface

The complete list of exports, with stability labels, is in the
[API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md#3-babystackcore).
Summary:

- Functions: `defineConfig`, `createStack`, `createPool`, `computeInvalidationHash`, `redactSecrets`.
- Class: `BabystackError`. Function: `isBabystackError`. Constant: `BASELINE_FORMAT_VERSION` (bumped when the dump format changes, so
  every cached baseline is invalidated).
- Types: `Engine`, `Mode`, `EnvMap`, `ProvisionSpec`, `Instance`, `Baseline`, `Lease`, `SeedSpec`,
  `EngineAdapter`, `BabystackErrorCode`, `Clock`, `CommandRunner`, `CommandResult`, `CommandOptions`,
  `Pool`, `Stack`, `StackDeps`, `InvalidationInputs`, and the config types (`BabystackConfig`,
  `ServiceConfig`, `MysqlService`, `RedisService`, `MinioService`, `DynamoService`, `ElasticmqService`,
  `LocalstackService`, `BaselineConfig`, `TestPolicy`).

## Errors

Every error babystack raises is a `BabystackError` with a `code`; branch on `code`, never on the message.

| Code             | Raised here by | What you see                                                                                 |
| ---------------- | -------------- | -------------------------------------------------------------------------------------------- |
| `CONFIG_INVALID` | `defineConfig` | ``babystack config must define at least one service under `services`.``                      |
|                  |                | `service name "<name>" is invalid — use only letters, digits, and underscores (1–32 chars).` |
|                  |                | `service "<name>" has an unknown engine: <engine>.`                                          |

Other behaviour worth knowing:

- `createStack` rethrows the original error if provisioning succeeded but `waitReady` or `buildBaseline`
  failed, after a best-effort `dispose` of the instance (a failing dispose never masks the original error).
- `Pool.releaseAll()` keeps closing leases when one fails, then throws one `AggregateError`
  (`releaseAll: N lease(s) failed to close`) carrying every failure.
- The other codes in `BabystackErrorCode` (`CONFIG_NOT_FOUND`, `DOCKER_UNAVAILABLE`, `PROVISION_FAILED`, `WAIT_READY_TIMEOUT`,
  `BASELINE_BUILD_FAILED`, `BASELINE_CORRUPT`, `LEASE_FAILED`, `DISPOSE_FAILED`) are raised by the packages
  that do I/O, and are listed in the
  [error table of the API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md#12-error-codes).
- Use `isBabystackError(value)` rather than `instanceof BabystackError` when two copies of core may be
  installed: it checks a brand shared by all copies and never throws. It recognises errors from any copy of
  core that includes this check (errors from 0.1.0 carry no brand), and a structured clone (for example
  `postMessage`) drops the brand.

## Related documents

- [Architecture guide](https://github.com/babystack/babystack/blob/main/docs/guide/architecture.md): the two axes and the `EngineAdapter` seam.
- [API reference](https://github.com/babystack/babystack/blob/main/docs/guide/api-reference.md): every export, config field, command, variable and error code.
- [Root README](https://github.com/babystack/babystack/blob/main/README.md)

Licensed **Apache-2.0**.
