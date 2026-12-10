---
"@autometa/cli": major
---

The standalone runtime no longer supports builder projects (D-67). `AUTOMETA_STANDALONE_LEGACY` and the code it chose are gone: every run goes through the project model, and a project with features and no suite tree runs on an empty tree, so each step is reported as undefined. A group the tree gives no node is an empty node (`AM2532`) and no longer fails its feature (`AM2112` is retired). `autometa verify` and `autometa steps` no longer read builder environments, and `@autometa/runner` is no longer a dependency; `@autometa/suite-tree` is, because the runtime builds environments with it. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
