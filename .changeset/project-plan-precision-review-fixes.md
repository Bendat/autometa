---
"@autometa/project": patch
---

Review fixes for the step plan, so a plan that binds a step is a run that finds it. An expression is compiled against the parameter types of the environment the feature runs in, so an inherited root expression using a group's `{drinkSize}` matches. Under `stepScoping: global` the first definition registered in the feature's environment wins, as in a run, instead of the one on the nearest node. A definition registered with `And` or `But` no longer runs an explicit `Given`, `When` or `Then` step, so a `Given`/`And` pair with the same text is not reported as AM2102 for the `Given`. An outline's usage is the union of its example rows, counted once per scenario, so a definition a bound row runs is not reported unused (AM2109) because another row is undefined. AM2105 is not reported when the project exports a single steps environment. The plan reads each steps environment's parameter registry once, not once per candidate match.
