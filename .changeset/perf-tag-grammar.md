---
"@autometa/project": minor
"@autometa/cli": patch
---

The tags performance mode reads are one grammar, `readPerfTag` in `@autometa/project`: `@perf` and
`@perf:weight=<number>`. AM1028 now warns only on a `@perf:` tag outside it ("not a tag performance mode
reads"), with the tag it likely meant; `@perf` and a weight no longer warn, so a plain run treats a tagged
scenario as any other. A weight that is not a number above 0 is AM3604 at plan time too: an error for
`verify`, printed by the preflight while the run goes on, and `--strict` stops on it. `autometa perf` reads
its tags with the same grammar.
