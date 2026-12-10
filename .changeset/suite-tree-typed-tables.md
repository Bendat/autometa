---
"@autometa/suite-tree": major
---

A step declares the table and the doc string it reads, and `table` and `docString` on its world are typed by the declaration.

`StepOptions` is now `{ timeout?, table?, docString?, transpose? }` (a step pack's steps take the same options). `table` takes `tableOf(...)`, a spec or a registered `defineTableType(...)` value; `docString` takes `docStringOf()`, `docStringOf.json(Schema)` or a registered `defineDocStringType(...)` value; each can be `.optional()`. `node.tableOf` and `node.docStringOf` are typed with the node's parameter types, so a column can name `"menuRegion"`. `tableTypes` and `docStringTypes` on a node are now read and inherited: a step names a registered type, and one the node and its ancestors do not list is a compile error (and `AM2502` where it is not type-checked).

This is breaking:

- **Undeclared means none.** A step that declares no table has no table. Its handler's `table` and `docString` are message types (`'This step declares no table: add { table: tableOf(...) } to its options'`), so `table.hashes()` is a compile error that says what to add. A feature that gives a table to such a step fails it when it starts with `AM2302`, and a doc string with `AM2309`, before its handler runs. A declared table or doc string the feature does not give is `AM2301` or `AM2309`, unless it is `.optional()`.
- **`docString` is an object.** `content` is the text, `contentType` is what follows the opening quotes (or `undefined`), and `value` is there when the declaration converts it. It was a string.
- **`table` is typed by the step's declaration.** `tableOf()` with no columns is a table of strings, as before; `tableOf({ shots: "int" })` converts the cells. A table the step may not get is `tableOf().optional()`.

To port a step, add the option the message names: `{ table: tableOf() }`, or `{ docString: docStringOf() }` and `docString.content`. The node's `World` type has no `table` or `docString` (a step's handler gets them added), so a helper typed `World` takes the world of any step, whatever it declares. `tableOf` and `docStringOf` are also exported for a step pack written before it is attached to a node. The plan-time check of the same rules comes later; `undeclaredStepData` in the package is the pure check it will call.
