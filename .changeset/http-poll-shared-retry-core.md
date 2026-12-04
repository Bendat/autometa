---
"@autometa/http": minor
---

`HTTP.poll` now runs on the retry core it shares with `ensure.eventually` (`pollUntil` from `@autometa/assertions`). Its options, errors and timing are unchanged, and `timeout` and `interval` also accept strings such as `'500ms'`, `'30s'` and `'2m'` (type `Duration`).
