---
"@autometa/cucumber-expressions": major
---

Remove the `autometaParameterTypes` preset and the `booleanParameterType`, `boolParameterType`, `dateParameterType`, `ordinalParameterType` and `textParameterType` definitions (D-100 item 11). They fed `CucumberRunner.builder().parameterTypes(...)`, which is gone, and no tree-shaped preset replaces them: paste the `defineParameterType` definitions you use onto the node that needs them. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
