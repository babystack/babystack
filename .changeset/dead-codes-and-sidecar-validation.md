---
'@babystack/core': minor
'@babystack/runtime': patch
'@babystack/docker': patch
---

`@babystack/core` adds `isBabystackError(value)`, a brand check that also recognises an error built by a second installed copy of core (where `instanceof` fails) and never throws, and removes the error codes `ENV_READ_TOO_EARLY` and `NOT_IMPLEMENTED`, which nothing ever threw. `@babystack/runtime` now validates the baseline sidecar instead of trusting it: invalid JSON, a missing or mistyped field, or a `ref` other than the service's own dump is reported as `BASELINE_CORRUPT`, `baby wake` disposes and rebuilds on it, and `home`/`reset` report it rather than "nothing is awake". A config file or watched file that exists but cannot be read now fails with `CONFIG_INVALID` instead of being silently left out of the invalidation hash. `@babystack/docker`'s `gc` throws `DOCKER_UNAVAILABLE` when `docker ps` fails and one `DISPOSE_FAILED` naming every container it could not remove, instead of returning an empty list or ignoring failed removals.
