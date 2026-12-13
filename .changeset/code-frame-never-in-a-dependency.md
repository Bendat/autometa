---
"@autometa/errors": patch
"@autometa/executor": patch
"@autometa/messages": patch
---

A failure's code frame no longer lands in a dependency. A dry run whose step did not resolve showed a code frame at commander's `parseAsync` in `node_modules`. `isFrameworkStackFile` (the one rule for whose stack frame is whose, from `@autometa/errors/node`) now treats any frame under a `node_modules` folder as not the project's, so the code frame is the project's own first frame, or the step definition's line, or none; the dependency's frames are counted in the "n frames hidden" line, and `AUTOMETA_STACK=full` still prints them.
