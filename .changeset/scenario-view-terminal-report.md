---
"@autometa/messages": minor
"@autometa/gherkin": minor
---

`@autometa/messages` has two new entry points. `@autometa/messages/view` holds the **scenario view**, a plain-data record of one scenario (its place, its attempts, and for each attempt every step and hook with status, duration, location, error, log entries and attachments), and `createScenarioViews`, a listener for `registerTestListener` that builds one view for each scenario from the events and calls you when the scenario is over. `@autometa/messages/terminal` holds `createTerminalReport`, the one renderer that lays a view out for a terminal: a scenario that passed is one line, and one that did not pass lists its steps with the error printed under the step that failed. `AUTOMETA_STACK=full` prints every stack frame. See the new reference page "Terminal output" and the new events section "One result per scenario".

`@autometa/gherkin`: `SimplePickleFeatureRef`, `SimplePickleRuleRef` and `SimplePickleScenarioRef` gain an optional `keyword`, the word as written in the feature file (so a German feature shows `Funktionalität:` and not `Feature:`). The pickle generator fills it in; an absent keyword reads as the English word.
