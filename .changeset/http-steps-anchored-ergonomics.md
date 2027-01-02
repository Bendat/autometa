---
"@autometa/http": minor
---

Mapped HTTP steps:

- An anchored pack, `defineHttpSteps(node, name, config)`, takes `clients`, and a new `http`: a client
  fixture's name, a client, or `(world) => client`, so a pack can reach a client your own class holds.
  `.with({ http })` takes the same on an anchored pack.
- `.with(...)` on an anchored pack keeps the anchor's world in its type.
- `storeAs` is optional: an action without it stores no response.
- `clients` with a literal list now type-checks.
- A failed `matches` or `contains` step diffs only what its placeholders did not accept, and is headed
  as a match instead of `toEqual`.
