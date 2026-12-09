# Changelog

All notable changes to babystack are recorded here, in the
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) form. Every package is released together at one version.

## [Unreleased]

### Added

- **@babystack/core:** `isBabystackError(value)`, a brand check that works when two copies of core are installed, where `instanceof` fails, and never throws.

### Removed

- **@babystack/core:** the error codes `ENV_READ_TOO_EARLY` and `NOT_IMPLEMENTED`, which nothing ever threw.

### Fixed

- **@babystack/runtime:** a corrupt or tampered baseline sidecar (invalid JSON, a missing or mistyped field, or a `ref` other than the service's own dump) is reported as `BASELINE_CORRUPT`, and `baby wake` rebuilds it instead of trusting it; `baby home` and `baby reset` report the error instead of "nothing is awake". Sidecars written by 0.1.0 pass the new checks unchanged.
- **@babystack/runtime:** a config file or a watched `invalidateWhenChanged` file that exists but cannot be read fails with `CONFIG_INVALID` instead of being silently left out of the invalidation hash, which could have kept a stale baseline after the file changed.
- **@babystack/docker:** `gc` throws `DOCKER_UNAVAILABLE` when `docker ps` fails and one `DISPOSE_FAILED` naming the containers it could not remove (after trying all), instead of returning an empty list or ignoring failed removals.

## [0.2.0] — 2026-12-09

### Added

- **@babystack/core:** the error code `CONFIG_NOT_FOUND`.
- **@babystack/runtime:** a missing config file is reported as `CONFIG_NOT_FOUND`, naming the path it looked for, instead of a raw import error.

### Changed

- Releases are now published from a pushed version tag, with npm provenance.
- **@babystack/cli:** `baby --json` failures now report `{ "ok": false, "code": "<CODE>", "error": "<message>" }`: the error code is its own field instead of a prefix of `error`, and every failure carries both. The CLI-only codes are `UNEXPECTED` (not a babystack error), `NOT_AWAKE` (nothing is awake), `CHECKS_FAILED` (`baby doctor` with a failing check, which also keeps `checks`) and `UNKNOWN_COMMAND`.
- **babystack:** the README leads with what babystack gives coding-agent tasks and test runs.
- **@babystack/vitest:** the `vitest` peer dependency is now `>=4`, the major CI tests (it was `>=2`, but no
  earlier major was ever tested). Projects on Vitest 2 or 3 stay on 0.1.x.
- **@babystack/runtime:** `provisionStack` also returns `removeRunCache()`, which deletes the run's seed-dump folder.
- **All packages:** each package README now explains how it works, what it stores and where, and every error it can raise, with links that work on npmjs.com.
- **@babystack/runtime:** the two `CONFIG_INVALID` messages now say what is supported ("Exactly one service is supported; got N." / "Only the 'mysql' engine is supported; service "<name>" is '<engine>'.") instead of naming an internal planning phase; the error code is unchanged. Type comments in **@babystack/core**, **@babystack/docker** and **@babystack/vitest** were reworded the same way.

### Fixed

- **@babystack/vitest:** each run's seed dump under `.babystack/cache/runs/` is removed when the run ends, and
  folders left by interrupted runs are removed by a later run once they are a day old and their container is gone.
- **@babystack/docker:** `DockerBackend.find` throws `DOCKER_UNAVAILABLE` when `docker ps` fails instead of
  returning an empty list, so a Docker failure is never mistaken for "nothing running".

### Security

- **@babystack/docker:** the minted MySQL root password is passed to `docker run` by name, so it no longer appears in the host's process list while the container starts.
- **@babystack/core:** `redactSecrets` no longer slows down quadratically on long crafted input (Node 24, measured
  locally): its rule for credentials in a URL took 8.3 s on a 240 KB line of repeated `a://b:`, and its rule for
  JSON Web Tokens took 21 s on a 240 KB line of repeated `eyJ-`; both now take a few milliseconds. A URL password
  longer than 1024 characters is redacted even with no `@` after it, which also cuts a URL with a port and over
  1024 characters before any space; a URL user name over 256 characters is not matched.
- **@babystack/cli:** `baby doctor`'s check for `DATABASE_URL` read at import no longer slows down quadratically on
  long source lines: crafted lines of 40 to 520 KB took 1 to 12 s and now take under a millisecond. It also stops
  flagging `DATABASE_URL` mentioned in a comment on a Windows (CRLF) line.

## [0.1.0] — 2026-07-21

- The first public release, published by hand, without provenance. See [`docs/ROADMAP.md`](docs/ROADMAP.md) for what
  shipped.
