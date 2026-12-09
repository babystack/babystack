# Changelog

All notable changes to babystack are recorded here, in the
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) form. Every package is released together at one version.

## [Unreleased]

### Changed

- Releases are now published from a pushed version tag, with npm provenance.
- **@babystack/vitest:** the `vitest` peer dependency is now `>=4`, the major CI tests (it was `>=2`, but no
  earlier major was ever tested). Projects on Vitest 2 or 3 stay on 0.1.x.

## [0.1.0] — 2026-07-21

- The first public release, published by hand, without provenance. See [`docs/ROADMAP.md`](docs/ROADMAP.md) for what
  shipped.
