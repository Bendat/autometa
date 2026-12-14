---
"@autometa/cli": minor
"@autometa/project": minor
"@autometa/scopes": patch
---

Standard (TC39) decorators and `accessor` fields now compile under the standalone runtime. `@autometa/cli` moves its runtime esbuild from 0.18 to 0.28: esbuild lowers decorators from 0.21, and 0.18 refused them ("Transforming JavaScript decorators to the configured target environment is not supported yet"). The compile options the CLI passes are unchanged and nothing else in them needed adapting: the default `builder.target` of `node20` lowers decorators and `accessor` for Node 20 and 22, and a `tsconfig.json` with `experimentalDecorators: true` still gives legacy decorators. A `builder.target` of `esnext` leaves decorators in the bundle, which Node cannot parse.

The check before a run read step files with jiti, whose compiler fails on `accessor` and silently compiles standard decorators as legacy ones, so `autometa run`, `steps`, `verify` and `env check` stopped on a decorated file (AM1109) or ran it differently from the run. The CLI now hands a file that has decorators or `accessor` fields to esbuild first, through a new `transformSource` option of `loadProject` in `@autometa/project` (the CLI sets it; jiti still turns the result into modules). While a `transformSource` is set, jiti's disk cache is off, because what a hook does can depend on the `tsconfig.json` and a file it leaves alone today it may rewrite later; the checks compile each step file on every run as a result.

A rewritten file keeps its line numbers: esbuild's inline source map is composed with jiti's own and kept by file path, and `@autometa/scopes` and the preflight's detectors read a position in the rewritten code back to the line the author wrote it on, so `autometa steps` and the preflight name a step registered below a decorated class on its own line, for standard and for legacy decorators.
