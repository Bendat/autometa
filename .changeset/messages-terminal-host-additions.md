---
"@autometa/messages": minor
"@autometa/cli": patch
---

`@autometa/messages/terminal`: what a host that draws scenarios needs beyond the view.

- `TerminalReport.scenario(view, place?)` takes a `ScenarioPlace`: `project` is written dim after the scenario's name (`[chromium]`), for a host that runs the same features in several projects, and `attemptsAllowed` says how many attempts this scenario may make, so a flaky pass reads `passed on attempt 2 of 3` for a host whose retries are set per test.
- A heading or a scenario with an empty `keyword` is drawn as its name alone, for a test that has no Gherkin.
- `formatSummaryLine(counts, { environment?, color? })` is the line that ends a run, which the standalone runtime and the Playwright reporter both write. `@autometa/cli` writes its summary line through it; its output is unchanged. `held` counts the scenarios a quarantine entry holds (`Held: 1`, after the failures and before `Skipped`).
- `@autometa/messages/view` exports `fileUrlToPath`, which reads a `file://` URL as a path (`file:///C:/repo/a.ts` is `C:/repo/a.ts`, `%20` is a space), on any platform.
