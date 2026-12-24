---
"@autometa/project": minor
---

Part of performance mode (`autometa perf`, landing in stages): `@autometa/project` exports the `@perf` tag grammar
that a load reads (`readPerfTag`, `isPerfTag`, `perfValueAdvice`, `PERF_TAG`, `PERF_TAG_PREFIX`, `PERF_WEIGHT_PREFIX`,
`PERF_GRAMMAR_TEXT`) and the AM3604 code, and `TreeScope` names `vu`, one virtual user of a load. Nothing else
changes yet: `verify` and `preflight` still treat every `@perf` and `@perf:` tag as reserved (AM1028).
