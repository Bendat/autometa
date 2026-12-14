---
"@autometa/events": minor
"@autometa/executor": patch
---

`@autometa/events` exports `isStrictListenerFailure(error)` and `STRICT_LISTENER_FAILURE`: the dispatcher marks the error a strict listener throws, where it rethrows it, without replacing it (a thrown primitive or a frozen error is wrapped in an `Error` that carries it as `cause`). The executor uses it, so a strict listener that rejects on any event (step, hook, scenario or error) fails the host's test with its own error, is not retried, and is never held by a quarantine entry.
