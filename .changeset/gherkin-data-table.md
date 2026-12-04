---
"@autometa/gherkin": minor
---

Add `DataTable`, a grid of strings with cucumber-js's `raw()`, `rows()`, `hashes()`, `rowsHash()` and `transpose()` (same behaviour) and Cucumber-JVM's `row(i)`, `column(i | header)`, `cell(row, column)`, `subTable(fromRow, fromColumn, toRow?, toColumn?)`, `height`, `width` and `isEmpty`. Numbers are grid positions: the header row is row 0, as in `raw()`. Add `hashesBy(keyColumn?)`, which keys each body row by one column (it replaces the matrix table and `getCell`), and `asInstances(Class, { headerMap, strict })`. `createDataTable(raw, { transpose: true })` reads a vertical key/value table. Out-of-range access, unknown headers and duplicate keys throw errors that name the call and the table's size. Cells are never coerced.

`MatrixTable`, the `"matrix"` shape of `createTable`, and `getCell` / `getCellOrThrow` on the horizontal, vertical and matrix tables are now marked `@deprecated` with a pointer to `hashesBy()`. Nothing was removed.
