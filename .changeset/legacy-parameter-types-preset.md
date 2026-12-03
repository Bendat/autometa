---
"@autometa/cucumber-expressions": minor
---

feat(cucumber-expressions): add opt-in `autometaParameterTypes` preset

- New `autometaParameterTypes` export (`ParameterTypeDefinition[]`) with the v0 parameter types `boolean`, `bool`, `date`, `ordinal` and `text`, usable with `CucumberRunner.builder().parameterTypes(...)`.
- The individual definitions (`booleanParameterType`, `boolParameterType`, `dateParameterType`, `ordinalParameterType`, `textParameterType`) are exported as well.
- The v0 `primitive`, `any` and `unknown` types are intentionally not provided: `primitive` coerced ordinary words and guessed number formats, and `any`/`unknown` matched everything. Use `{int}`, `{float}`, `{string}`, `{word}`, `{date}`, `{boolean}` or a narrow custom parameter type instead.
- Opt-in only: the default registry is unchanged.
