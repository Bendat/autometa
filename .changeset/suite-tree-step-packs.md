---
"@autometa/suite-tree": minor
"@autometa/project": minor
"@autometa/core": minor
"@autometa/cli": minor
---

Step packs in the suite tree (slice 5, the last). `defineStepPack(name, { requires, state }, register)` writes a set of steps once, `defineStepPack(node, name, register)` anchors it to a node, `need<T>()` says what its steps read from the world, and `use: [pack]` attaches it to the root, a group or a module. A pack attached to a node whose world or parameter types fall short is a compile error that names what is missing. A pack can keep private state (`slot` and `response`) that is never on the world; every attachment on a chain shares one store per scenario, and `pack.state.<slot>` reaches it from a step or hook that runs under a node with the pack attached. A pack's steps follow the node's scoping rule, run with that node's world, and are reported by `autometa steps` as `[node, pack name]`; a duplicate or ambiguity with a node's own step is reported as for any twins, and a pack's steps are never listed as unused. `defineStepPack` and `need` are exported from `@autometa/core`. `@autometa/project` reads the packs from the tree and carries `pack` on the step definitions. AM2501 is retired; new codes AM2527 (two different packs with one name on one chain) and AM2528 (a pack attached where a needed parameter type is missing, or outside its anchor).
