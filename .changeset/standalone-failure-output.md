---
"@autometa/cli": patch
"@autometa/executor": patch
---

The standalone reporter's failure output now shows your own code, and keeps a message in one piece. The code frame under a failed scenario skips every frame inside an Autometa package, in a workspace checkout (`packages/<name>/src`) and in an installed project (`node_modules/@autometa/<name>`, including pnpm's `.pnpm/@autometa+...` folders), on POSIX and Windows paths. Before, an undefined step (AM2101) showed `test-plan-builder.ts` and a missing required env key (AM2524) showed `resolve.ts` as the "Step implementation"; now the first is shown without a code frame, and the second shows the step's definition. An error's whole message, first line and the lines after it, is now printed together before the step list, instead of being split around the failing step row. See the new "Reading a failed scenario" section of the CLI reference.
