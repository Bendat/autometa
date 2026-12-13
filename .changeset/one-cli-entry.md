---
"@autometa/cli": minor
"@autometa/core": patch
---

The `autometa` command has one entry point. `@autometa/cli` exports `runCli`, the function its bin runs, and the bin in `@autometa/core` calls it, so the two no longer differ. A usage error (an unknown option, a missing argument) run through `@autometa/core` now exits with code 2 and prints its message once; it exited 1 and printed the message twice.
