---
"@autometa/http": major
---

A request made in a `Given` is setup and must succeed. A mapped action reached through `Given`, or an `And` or `But`
after one, now fails at its own step, with the exchange, when the answer is outside its `succeeds` statuses (`2xx` by
default). It used to store the response and go on. Say `mustSucceed: false` on an action whose setup is expected to be
refused; `mustSucceed: true` holds a `When` to the same rule. The technical steps add
`Given {METHOD} {word} succeeded` for the eight methods. Needs the `step.type` of this release's `@autometa/suite-tree`.
