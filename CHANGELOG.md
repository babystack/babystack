# Changelog

All notable changes to babystack are recorded here, in the
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) form. Every package is released together at one version.

## [Unreleased]

### Changed

- Releases are now published from a pushed version tag, with npm provenance.

### Security

- **@babystack/docker:** the minted MySQL root password is passed to `docker run` by name, so it no longer appears in the host's process list while the container starts.

## [0.1.0] — 2026-07-21

- The first public release, published by hand, without provenance. See [`docs/ROADMAP.md`](docs/ROADMAP.md) for what
  shipped.
