---
"@autometa/suite-tree": major
"@autometa/scopes": minor
"@autometa/executor": minor
"@autometa/project": minor
"@autometa/autometa": minor
---

A suite-tree hook takes a `name` and a `timeout`, and a step's and a hook's `timeout` is milliseconds or a duration string.

- `Before({ name: "warm cache", timeout: "5s" }, fn)`: every hook kind takes `{ name?, tags?, order?, timeout? }`. The name is an option and never a first argument (`Before("warm cache", fn)` is refused). A hook that overruns its `timeout` fails exactly as one that threw: its `signal` aborts, the later hooks of a `Before`-kind do not run, and every `After`-kind hook still runs. A timed-out `Before` reaches `After` as `scenario.status` of `'failed'` with the timeout in `scenario.error`. `BeforeAll`, `AfterAll`, `BeforeRun` and `AfterRun` honour `timeout` too, counted from when the hook starts.
- A failure names the hook in the tree's words, with the author's line, relative to the project and with `/`: `Before hook "warm cache" (src/cafe.steps.ts:36) timed out after 100ms`, not `Hook beforeScenario ...`. The name is the hook's description in the hook events, and the `name` of its `hook` message in the Messages stream; before, a tree hook had neither a name nor its author's line there.
- `timeout: "30s"` on a step: `'500ms'`, `'30s'`, `'2m'` and `'1h'` are accepted, the grammar of `test.timeout` and `ensure.eventually`. `@autometa/autometa` exports the `DurationString` type; `@autometa/executor` exports `parseDurationString`, and `ExecutionTimeoutError` takes the phrase that comes before `timed out`; `@autometa/scopes` exports `DurationString` and a hook's `source` option, so a library can give the author's line.

Breaking, so `@autometa/suite-tree` is `major`: registration now refuses a `timeout` of zero, a negative number, `NaN`, a malformed string such as `'30sec'`, and the `{ duration, unit }` object (and a tuple) on a step or a hook, with AM2502 ("write `'5s'` or `5000`"). TypeScript already rejected the object form on a step, but a JavaScript project could register it, and `timeout: 0` on a step quietly meant no timeout. A string given as a hook's first argument now says to write `{ name }`.
