---
"@autometa/http": patch
"@autometa/project": patch
---

A step of a `defineHttpSteps(...)` mapping is now located at its own entry in your mapping file, not at the line of the
`defineHttpSteps(` call: in `autometa steps`, the report, a failed check's `mapped in` and a refusal of that entry. An
entry that is not written as a key in that file keeps the call's line.
`autometa verify` takes a load error's line from the location the error names.
