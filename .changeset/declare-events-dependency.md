---
"@autometa/cli": patch
"@autometa/suite-tree": patch
---

`@autometa/events` is now a declared dependency of the cli and the suite tree, which load it at run time. Before,
it was found only through another package's install, which a strict installer does not provide.
