---
"@autometa/autometa": major
"@autometa/http": patch
---

Removes `@autometa/phrases`, `@autometa/datetime`, `@autometa/bind-decorator` and `@autometa/asserters` from 1.0.

The first three were re-exported by `@autometa/autometa`, and `asserters` served only `datetime` and `phrases`. 1.0 teaches none of them, so `@autometa/autometa` no longer exports what they exported (`Dates`, `Time`, `convertPhrase`, `Bind` and the rest of their names from the root) and the `@autometa/autometa/phrases`, `@autometa/autometa/datetime` and `@autometa/autometa/bind` subpaths are gone. The packages stay on npm at their last versions; a project that lists one keeps installing it.

[Packages that are gone in 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#packages-that-are-gone-in-10) says what to use instead of each, with before and after examples: a plain function or a parameter type for phrases, `Date` or your date library with `toBeWithin`, `toBeBefore` and `toBeAfter` on `ensure` for dates, an arrow-function property for `@Bind`, and `ensure` for the asserters.

`@autometa/http` only has a doc comment reworded: `statusCodeParam` no longer names `@autometa/phrases` as its origin.
