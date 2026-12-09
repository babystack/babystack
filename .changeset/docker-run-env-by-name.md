---
'@babystack/docker': patch
---

`DockerBackend.provision` passes container env to `docker run` by name (`-e NAME`), with the value in the `docker` process's own environment, so the minted MySQL root password no longer appears in the host's process list.
