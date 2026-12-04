---
"@autometa/executor": minor
"@autometa/config": minor
"@autometa/scopes": minor
"@autometa/runner": patch
---

Timeouts accept duration strings such as `'500ms'`, `'30s'`, `'2m'` and `'1.5h'`, the same forms `@autometa/assertions` takes for `ensure.eventually`. This works for the config `test.timeout`, and for feature, rule, scenario, step and hook timeouts. Numbers (milliseconds), `[value, unit]` tuples and `{ duration, unit }` objects keep working. A malformed string such as `'30sec'` fails with an error that lists the accepted forms (config validation rejects it at load time).
