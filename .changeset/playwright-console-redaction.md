---
"@autometa/playwright-executor": patch
---

A secret the run knows is masked in what a test writes to the console under Playwright. The standalone runtime already masked the console it captures; under Playwright the console was left to the host, so a token a step printed with `console.log` showed in Playwright's own stdout, its HTML report and its JSON report, and in Autometa's reporter. The worker now wraps `console.log`, `info`, `debug`, `warn` and `error` once, and a call whose text holds a registered secret is written as the masked text (`‹RELAY_TOKEN›`) before Playwright captures it. A call with no secret is passed on untouched. Direct writes to `process.stdout` and the other console methods are not masked.
