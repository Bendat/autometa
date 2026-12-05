---
"@autometa/project": minor
---

Add introspection mode to `loadProject` (`mode: "introspect"`). It imports each project file with a guard around the things a file should not do while it loads: spawning a process, opening a connection, starting a server, writing a file, reading `process.env` from project code, and leaving a timer or handle running. Findings are reported as `AM1101` to `AM1105`, a file that throws as `AM1109`, and a call to an Autometa API that needs a running scenario as `AM1108` (`guardIntrospection`, `isIntrospecting` and `IntrospectionGuardError` are exported, also from `@autometa/project/runtime`). A file that did not finish loading is listed in `LoadedProject.incomplete`, so the steps it may define are not reported as undefined. `exitCodeOfDiagnostics` returns `3` when any diagnostic is a load error and `2` otherwise. This is detection, not a sandbox: it catches what people do by accident.
