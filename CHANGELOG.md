# Changelog

All notable changes to babystack are recorded here, in the
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) form. Every package is released together at one version.

## [Unreleased]

### Changed

- Releases are now published from a pushed version tag, with npm provenance.

### Security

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
