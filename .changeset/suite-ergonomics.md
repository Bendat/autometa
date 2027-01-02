---
"@autometa/autometa": minor
"@autometa/cli": minor
"@autometa/config": minor
"@autometa/project": minor
---

- A module that `modules.discover` finds in a folder with no `node.*` file needs no empty node: it runs on its
  parent's node with no AM2532 warning. `Config.resolve` names such modules in `implicitModules`.
- `autometa verify` checks the arguments of a step on a group or module with no node, with the parameter types of the
  node it runs on.
- `autometa --version --verbose` lists the installed version of each Autometa package.
- `autometaVersion` in the `--json` documents of `list`, `steps`, `verify` and `env check` is the installed
  `@autometa/autometa`'s version, as `--version` prints it.
- `@autometa/autometa` exports the `Cleanup` type.
