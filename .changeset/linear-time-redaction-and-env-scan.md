---
'@babystack/core': patch
'@babystack/cli': patch
---

`redactSecrets` and `baby doctor`'s check for early `DATABASE_URL` reads run in linear time on long crafted input; they were quadratic (seconds on a few hundred kilobytes). In `redactSecrets`, a URL password longer than 1024 characters is redacted even with no `@` after it (which also cuts a URL with a port and over 1024 characters before any space), and a URL user name over 256 characters is not matched. The doctor check also stops flagging `DATABASE_URL` mentioned in a comment on a Windows (CRLF) line.
