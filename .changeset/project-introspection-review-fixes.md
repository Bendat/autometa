---
"@autometa/project": minor
"@autometa/cli": minor
---

Introspection mode and the preflight, after review. A step file that Autometa's own loader cannot import but the test runner may (a bare module name that only a Vite alias, tsconfig `paths` or Jest `moduleNameMapper` entry maps, a package that refuses to be required such as `vitest`, a `jest` or `vi` global) is now `AM1110`, a warning, instead of an `AM1109` error that stopped `autometa run` with exit 3. The file is reported under "Not checked", and `--strict` does not count it. A relative import that does not exist is still `AM1109`. A timer or handle a project file leaves running during the preflight is reported (`AM1105`) and then cleared or closed, so the CLI can exit. The detectors are switched off when a load ends, so a `child_process` or `fs` function a dependency captured during the load works as the original afterwards. The `@autometa/events` bus is swapped for an empty one during a load, so a listener an events file registers at the top level no longer runs twice. `copyFile` checks only its destination. An unrelated error thrown after a caught blocked call is reported as `AM1109`.
