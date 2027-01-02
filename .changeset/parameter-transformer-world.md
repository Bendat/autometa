---
"@autometa/suite-tree": minor
"@autometa/executor": patch
"@autometa/project": patch
"@autometa/cli": patch
"@autometa/http": patch
---

A parameter type takes an optional `resolve(value, world)`: it is given what the transformer returned and the scenario's
world, and its result is the step's argument. The transformer is still given the captured text only.

- `resolve` runs with the step, within its timeout, and is not called once the step has ended. The fixtures it reads
  are ready for it: in step text, in a declared table's column and in a mapped HTTP step's table.
- A step's `step.started` event carries the captured text for such an argument, and `step.completed` the resolved
  value.
- `autometa verify` runs the transformer and leaves the step for the run, without calling `resolve`.
- A transformer or `resolve` that throws has the parameter type's name in front of its message.
- An asynchronous transformer's value reaches the handler and a mapped HTTP step table, as its type says. It used to
  arrive as a promise.
