# Changelog

All notable changes to babystack are recorded here, in the
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) form. Every package is released together at one version.

## [Unreleased]

### Added

- **@babystack/core:** the error code `CONFIG_NOT_FOUND`.
- **@babystack/runtime:** a missing config file is reported as `CONFIG_NOT_FOUND`, naming the path it looked for, instead of a raw import error.

### Changed

- Releases are now published from a pushed version tag, with npm provenance.
- **@babystack/cli:** `baby --json` failures now report `{ "ok": false, "code": "<CODE>", "error": "<message>" }`: the error code is its own field instead of a prefix of `error`, and every failure carries both. The CLI-only codes are `UNEXPECTED` (not a babystack error), `NOT_AWAKE` (nothing is awake), `CHECKS_FAILED` (`baby doctor` with a failing check, which also keeps `checks`) and `UNKNOWN_COMMAND`.
- **babystack:** the README leads with what babystack gives coding-agent tasks and test runs.
- **@babystack/runtime:** `provisionStack` also returns `removeRunCache()`, which deletes the run's seed-dump folder.

### Fixed

- **@babystack/vitest:** each run's seed dump under `.babystack/cache/runs/` is removed when the run ends, and
  folders left by interrupted runs are removed by a later run once they are a day old and their container is gone.
- **@babystack/docker:** `DockerBackend.find` throws `DOCKER_UNAVAILABLE` when `docker ps` fails instead of
  returning an empty list, so a Docker failure is never mistaken for "nothing running".

### Security

- **@babystack/docker:** the minted MySQL root password is passed to `docker run` by name, so it no longer appears in the host's process list while the container starts.

## [0.1.0] — 2026-07-21

- The first public release, published by hand, without provenance. See [`docs/ROADMAP.md`](docs/ROADMAP.md) for what
  shipped.
