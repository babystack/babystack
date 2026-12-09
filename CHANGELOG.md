# Changelog

All notable changes to babystack are recorded here, in the
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) form. Every package is released together at one version.

## [Unreleased]

### Changed

- Releases are now published from a pushed version tag, with npm provenance.
- **@babystack/runtime:** `provisionStack` also returns `removeRunCache()`, which deletes the run's seed-dump folder.

### Fixed

- **@babystack/vitest:** each run's seed dump under `.babystack/cache/runs/` is removed when the run ends, and
  folders left by interrupted runs are removed by a later run once they are a day old and their container is gone.
- **@babystack/docker:** `DockerBackend.find` throws `DOCKER_UNAVAILABLE` when `docker ps` fails instead of
  returning an empty list, so a Docker failure is never mistaken for "nothing running".

## [0.1.0] — 2026-07-21

- The first public release, published by hand, without provenance. See [`docs/ROADMAP.md`](docs/ROADMAP.md) for what
  shipped.
