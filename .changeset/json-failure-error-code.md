---
'@babystack/cli': minor
'@babystack/core': minor
---

`baby --json` failures now report `{ "ok": false, "code": "<CODE>", "error": "<message>" }`: the error code is its own field instead of a prefix of `error`, and every failure carries both. The CLI-only codes are `UNEXPECTED` (not a babystack error), `NOT_AWAKE` (nothing is awake), `CHECKS_FAILED` (`baby doctor` with a failing check, which also keeps `checks`) and `UNKNOWN_COMMAND`. `@babystack/core` adds the error code `CONFIG_NOT_FOUND`: a missing config file is reported with its path instead of a raw import error.
