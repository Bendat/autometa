---
"@autometa/config": minor
---

An `env` block in a profile: `env.requirements` names sets of keys (`"KEY"`, `{ allOf }` or `{ anyOf }`) that a suite tree's `requires` can refer to, and `env.onMissing` (`"skip"` or `"fail"`) says what a scenario does when they are not met. Requirements merge by name across profiles. The unknown-key check reads either object form (`{ allOf }` or `{ anyOf }`), nested, instead of reporting `anyOf` as an unknown key.
