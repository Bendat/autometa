---
"@autometa/suite-tree": minor
"@autometa/cucumber-expressions": minor
"@autometa/executor": patch
"@autometa/project": patch
"@autometa/cli": patch
"@autometa/http": patch
---

A parameter type's transformer can take the scenario's world: declare one parameter more than the regexp has capture
groups, `(text, world) => ...`. A transformer of the text only is called as before.

- The conversion runs with the step, within its timeout. A step's `step.started` event carries the captured text for
  such an argument, and `step.completed` the converted value.
- `autometa verify` leaves a step whose conversion reads the world for the run.
- A transformer that throws now has the parameter type's name in front of its message.
- An asynchronous transformer's value reaches the handler, as its type says. It used to arrive as a promise.
- A transformer's second and later parameters are typed `any` unless annotated (they were `string`).
