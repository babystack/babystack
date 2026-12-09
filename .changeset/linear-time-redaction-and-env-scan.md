---
'@babystack/core': patch
'@babystack/cli': patch
---

`redactSecrets` and `baby doctor`'s check for early `DATABASE_URL` reads run in linear time on long crafted input; they were quadratic (seconds on a few hundred kilobytes). The doctor check also stops flagging `DATABASE_URL` mentioned in a comment on a Windows (CRLF) line.
