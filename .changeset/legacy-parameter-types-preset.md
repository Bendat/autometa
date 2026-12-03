---
"@autometa/cucumber-expressions": minor
---

feat(cucumber-expressions): add opt-in `autometaParameterTypes` preset

- New `autometaParameterTypes` export (`ParameterTypeDefinition[]`) with the v0 parameter types `boolean`, `bool`, `primitive`, `date`, `ordinal`, `text`, `any` and `unknown`, usable with `CucumberRunner.builder().parameterTypes(...)`.
- The individual definitions (`booleanParameterType`, `primitiveParameterType`, ...) are exported as well.
- Opt-in only: the default registry is unchanged.
