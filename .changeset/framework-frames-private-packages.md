---
"@autometa/errors": minor
"@autometa/executor": patch
"@autometa/cli": patch
---

One rule now decides which stack frames belong to Autometa, and the executor and the CLI both use it. It lives in the Node-only subpath `@autometa/errors/node` as `isFrameworkStackFile`, with the `PackageManifest` and `PackageNameReader` types it reads folders through. The main `@autometa/errors` entry no longer imports Node built-ins, so `@autometa/project/pure` stays browser-safe. A package whose `package.json` says `"private": true` is never the framework, so a step file in a private `@autometa/*` example or conformance project is the project's own code: a failed `ensure` there now points its code frame at the line that threw, not at the step definition. The CLI's failure output drops the frames of `packages/assertions` and of other workspace packages that the old rule missed, and it no longer keeps the first frame of a stack whatever it is. It cuts to the project's frames before it limits their number.
