---
"@autometa/gherkin": patch
---

A `Rule`'s Background steps are now in the pickles of its scenarios and outline rows, after the Feature's Background, as
in Cucumber's own pickle compiler. They ran before, but had no step events, attachments made in them went to the scenario
rather than the step, and the Messages stream could not match the scenario to its Gherkin, so the report showed its steps
without keywords or lines and left the Rule's Background out.
