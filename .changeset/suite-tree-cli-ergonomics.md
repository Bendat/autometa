---
"@autometa/config": minor
"@autometa/autometa": minor
"@autometa/suite-tree": minor
"@autometa/cli": patch
---

- Allow `modules.groups` entries with `modules: []` or omitted `modules` (defaulting to `[]`), and allow `config.resolve({ groups, modules })` when `modules.groups` is declared without `modules.relativeRoots`.
- Fix `autometa run -g/-m` (native runners and standalone) to narrow features using the resolved project model without requiring `modules.relativeRoots`.
- Type `world.table` as `DataTable | undefined` and `world.docString` as `string | undefined` on suite-tree steps and step packs, and re-export `type DataTable` from `@autometa/autometa` and `@autometa/suite-tree`.
