---
"@autometa/http": major
"@autometa/suite-tree": patch
---

**Breaking:** a key that a mapping does not take is refused when the mapping loads, and tier 1's pack exposes only its response.

A key that `defineHttpSteps` or `httpSteps.with(...)` did not take was ignored: `suceeds: 201` ran the action with the default status and passed. It is now refused with `AM4501`, which names the nearest key and the keys the object takes, in a mapping's config, an action, a check, a table, `pack.with(...)` and `httpSteps.with(...)`. An action with `call` also refuses the request keys (`path`, `query`, `headers`, `withoutHeaders`, `body`, `returns`), since a call makes no request; a `steps` key is refused, as the mapping has no composite step.

`httpSteps.state` exposes `response` only. The types `RequestDraft` and `SavedResponseRecord` are no longer exported from `@autometa/http/steps`, and `httpSteps.state.draft` and `httpSteps.state.saved` are gone from the types.

The one-line fix: remove the ignored key, or correct its spelling to the one the message suggests (`suceeds` to `succeeds`). A hand-written step that read `httpSteps.state.saved` reads the saved response by its phrase through `And I save the response as` and the templates instead.

`@autometa/suite-tree`: `@autometa/suite-tree/internal` exports the wording of the unknown-key refusal (`nearestKey`, `joinList`), so `@autometa/http` words its AM4501 the same way. Nothing public changes.
