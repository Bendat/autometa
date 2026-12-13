---
"@autometa/suite-tree": patch
---

Two compile errors on a node now say what to do where TypeScript prints them. A `fixtures` entry that redeclares an inherited fixture without `override(...)` (or overrides one with another type, overrides a name nothing inherits, or takes a name the world already uses) is reported on the `fixtures` key, and the last line of the error is the advice (`fixture db is inherited: replace it with override(...), ...`) instead of a property the declaration is "missing". A group or module given an `env` of its own, `env: defineEnv({ ... })`, now carries the AM2521 advice (`write env: (parent) => ({ ... }), or extend the parent schema with parentEnv.extend(...)`) in the compiler's message, where it used to end on `Type 'unknown' is not assignable to type '{ ... }'`. Types only: nothing changes at run time.
