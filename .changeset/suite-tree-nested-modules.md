---
"@autometa/suite-tree": minor
---

A module can declare submodules: `module.module(name, decl?)` returns a submodule node, at any depth the config's `submodules` declares. Its path is `<group>/<module>/<name>`, so `root.group("shop").module("billing").module("refunds")` is `shop/billing/refunds`. It takes the steps, fixtures and hooks of every node above it, the same as a module under its group. An undeclared submodule is still AM2504. The type of a module node now has `module`; a step's world does not.
