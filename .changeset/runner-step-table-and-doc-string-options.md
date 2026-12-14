---
"@autometa/runner": minor
"@autometa/autometa": minor
---

A step can declare its table and doc string in its options, and `world.table` and `world.docString` are then typed. The steps environment gains `tableOf` (column types name the runner's own parameter types, so a misspelt name does not compile) and `docStringOf`; `defineTableType`, `defineDocStringType` and the Standard Schema types come from `@autometa/gherkin`, which `@autometa/autometa` re-exports.

```ts
const { When, tableOf, docStringOf } = runner.steps();

When(
  "I place these orders",
  async (world) => {
    for (const order of world.table.hashes()) {
      order; // { drink: string; shots: number }
    }
  },
  { table: tableOf({ drink: "string", shots: "int" }) }
);

When(
  "I submit this order",
  (world) => world.docString.value, // typed by the schema
  { docString: docStringOf.json(OrderSchema) }
);
```

`transpose: true` reads a vertical (key/value) table through the same declaration and needs a `table`. `tableOf(...).optional()` and `docStringOf(...).optional()` make `table` / `docString` possibly `undefined`. A step that declares nothing is unchanged, and `world.runtime.requireDataTable()`, `requireTable` and the doc-string helpers keep working. The runner now depends on `@autometa/gherkin`.
