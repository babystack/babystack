---
'@babystack/runtime': minor
'@babystack/vitest': patch
---

Each Vitest run's plaintext seed dump under `.babystack/cache/runs/` is now removed when the run ends (in both `destroy` and `keep` modes), and folders left by interrupted runs are removed by a later run once they are a day old and their container is gone. `provisionStack` also returns `removeRunCache()`, which deletes the run's seed-dump folder, and removes that folder itself when provisioning fails.
