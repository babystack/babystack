---
'@babystack/runtime': minor
'@babystack/vitest': patch
---

Each Vitest run's plaintext seed dump under `.babystack/cache/runs/` is now removed when the run ends (in both `destroy` and `keep` modes), and run folders left by killed runs are removed at the start of a later run once they are 24 hours old. `provisionStack` also returns `runCacheDir` so a caller can remove its run's folder, removes that folder itself when provisioning fails, and the runtime exports `removeRunCache` and `sweepStaleRunCaches`.
