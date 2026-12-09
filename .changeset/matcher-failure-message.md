---
"@autometa/suite-tree": minor
---

feat(suite-tree): a matcher's `check` may say why it failed (D-93). `defineMatcher`'s `check` returns `{ pass, message? }`, synchronously or as a promise. `message` is text, or a function of whether the check was negated (`ensure(x).not.<matcher>()`), and it replaces the generic `Expected value to pass <matcher>(...)` line of the failure; the received value and the matcher's name stay. Inside `toEqual` and `toMatchObject`, a failed `is.<matcher>()` keeps the diff and shows the message beside the matcher in it. Additive: a `check` that returns `{ pass }` fails as before. A `message` that is neither text nor a function is `AM2502`. The new `MatcherVerdict` type names what `check` returns.
