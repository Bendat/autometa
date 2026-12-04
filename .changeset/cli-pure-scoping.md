---
"@autometa/cli": patch
---

The standalone runtime now places features and filters steps with the shared rules in `@autometa/project/pure` instead of its own copy. Behaviour is unchanged for valid projects: the same node per feature and the same visible steps in the same order, which a differential test over thirteen fixture projects checks against the old code. Equal-rank step definitions keep registration order, as in the earlier fix; where two definitions of the same rank match one step, the earlier-registered one wins.

One visible change: a directory-scoped feature (`hoistedFeatures.scope: "directory"`) under a folder that names a group or module the config does not declare, with `hoistedFeatures.strict` on (the default), now stops the run with `AM2108` and exit code 2, printed on one line without a stack trace. It stopped the run before, with a plain error and exit code 1; the message now names the feature relative to the project root.
