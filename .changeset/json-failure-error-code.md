---
'@babystack/cli': minor
'@babystack/core': minor
---

`baby --json` failures now report `{ "ok": false, "code": "<CODE>", "error": "<message>" }`: the error code is its own field instead of a prefix of `error`, failures that are not babystack errors report `UNEXPECTED`, and "nothing is awake" reports `NOT_AWAKE`. `@babystack/core` adds the error code `NOT_AWAKE`.
