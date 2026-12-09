---
'@babystack/cli': minor
'babystack': patch
---

`baby <command> --help` now prints the usage text instead of running the command, and a flag or word a command does not accept (a misspelled flag, `--rebuild` on a command other than `wake`, an extra word) fails with the new CLI-only code `UNKNOWN_ARGUMENT` instead of being ignored. `@babystack/cli` exports `main()`, which both `baby` bins now call: it sets `process.exitCode` instead of calling `process.exit`, so large piped output is no longer cut short, and it reports a rejected run as `baby: <message>` on stderr. A thrown value that cannot be turned into a string is reported as `UNEXPECTED` instead of crashing.
