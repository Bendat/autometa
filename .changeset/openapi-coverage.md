---
"@autometa/openapi": minor
"@autometa/cli": minor
---

Add API coverage of an OpenAPI spec from the exchange ledger. `autometa coverage openapi --messages <run.ndjson...>` reads one or more run streams (shards and runs merge), measures each spec in `openapi.specs` against the calls recorded with its hash, and writes `<spec>.coverage.json` (complete, `version: 1`) and `<spec>.coverage.md` to `--out` (default `reports`). It counts operations (full, partial or not hit) and declared statuses (`4XX` once, covered by any 4xx; `default` is not a target), and reports undocumented calls, ambiguous matches and undeclared statuses. `--threshold operations=80 statuses=50` and `--fail-on undocumented-operation|undeclared-status|ambiguous-match` gate the report: a failed gate exits 8, and the files are still written. Calls recorded against another version of a spec, or by a client with no spec, are listed as not counted instead of mixed in.

`@autometa/openapi` exports `computeCoverage`, `renderCoverageMarkdown` and the coverage types (pure), and `@autometa/openapi/runner` exports `runCoverageOpenapi`, `readExchanges` and `parseGate`. New error codes `AM4418` (a run stream that cannot be read) and `AM4419` (an option that cannot be used).
