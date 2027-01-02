---
"@autometa/playwright": minor
---

Participants in `@autometa/playwright/ui`: the people of a scenario, each a name, a role and a Playwright browser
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
