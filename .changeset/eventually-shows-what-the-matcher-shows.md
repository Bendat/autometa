---
"@autometa/assertions": patch
---

`ensure.eventually(...)` that runs out of time or attempts shows what the failed matcher showed of the last value, not the value itself. For the built-in matchers that is the same value; for a custom matcher whose verdict chose less (`actual`), such as the HTTP matchers, which show a response's status and never the response with its request's headers, the `Last value:` line and the error's `actual` are that. `lastValue` still holds the raw value for code, and is no longer enumerable, so a reporter that prints the error does not print it.
