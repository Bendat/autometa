---
"@autometa/http": minor
"@autometa/autometa": minor
---

HTTP steps send and check "the message" inside an envelope (Pub/Sub push, CloudEvents, your own).

- Technical steps: `httpSteps.with({ envelope })`, then `Given the message is:`, `the message is the file {string}`
  (and `... with:`), `the message attributes are:`, and `Then the message at {string} matches:` / `contains:`,
  `the response message matches:` / `contains:`, `the message attributes at {string} contain:`. Without an envelope they
  fail with `AM4508`.
- Mapped steps: `envelope` on the config or an action, `message` and `attributes` beside `body`, and `message: true` or
  `{ at }` on a check, with `ctx.message` in `check`.

The new step texts are part of `httpSteps`, so a step of your own with the same text is now ambiguous with it.
