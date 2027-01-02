# @autometa/playwright

## 0.1.0

### Minor Changes

- cb4e3c177: A new package, `@autometa/playwright`, with its first entry, `@autometa/playwright/ui`: describe where things are on a
  page as typed values (`by.*` locators, element kinds, components, pages and lists), and resolve them in a Playwright
  page or inside a `Locator` with `on`. Element states (`state.*`) are typed by element kind. Participants, behaviours and
  the `will` chain come in later releases.
- 6cf008369: Participants in `@autometa/playwright/ui`: the people of a scenario, each a name, a role and a Playwright browser
  context of their own.

  - `defineRoles("customer", "barista")` declares the roles and two parameter types typed by them: `{participant}`, which
    a step receives as that scenario's participant, and `{role}`, the role union.
  - `participants(roles, options)` is a package fixture of scenario scope, with typed options that may be a function of
    the world. Every role is configured, with its sign-in, base URL, device (one of Playwright's `devices`, by name),
    patience and any other context option. Personas and a default participant can be configured too.
  - `participants.bind(name, role)` binds a name for one scenario, in a step the suite writes; "I" is a name like any
    other. `participants.default` is Playwright's own page and context.
  - Each participant's context is made from the browser of Playwright's `context` when a step first names them, and
    closed when the scenario ends. Where the project records video, each participant's video is attached to the test.
  - A role's saved sign-in is an action, `act("sign in", (me) => ...)`, run once per worker per role in a fresh context,
    or a `storageState` file.
  - The fixture writes `browser` activity records when a participant joins and when a role signs in.
  - New error codes `AM3704` to `AM3707`.

### Patch Changes

- Updated dependencies [4c055bf79]
- Updated dependencies [457697bf1]
- Updated dependencies [a927bf181]
- Updated dependencies [51892816c]
- Updated dependencies [ef52d3a64]
- Updated dependencies [51892816c]
- Updated dependencies [ef52d3a64]
- Updated dependencies [7a6bde9db]
- Updated dependencies [e84a8f2b9]
  - @autometa/suite-tree@1.1.0
  - @autometa/assertions@1.1.0
  - @autometa/project@1.1.0
