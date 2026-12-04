---
"@autometa/assertions": minor
---

Add the table matchers `toMatchTable`, `toMatchTableInAnyOrder` and `toContainTableRows`. They compare an array of objects with the step's `DataTable` (cells compared as text, never coerced) or with rows built in code (compared by value, so a cell may be an `is.*` matcher value at any depth). Only the table's columns are compared; a header matches a field by name, camel-cased name or dotted path, and a header that matches no field is an error with a did-you-mean. A failure prints the rows as a table with `-` and `+` prefixes, the wrong cells by path, and the closest row when a single cell differs. The matchers work with `.not`, `ensure.soft` and `ensure.all`. The `"matrix"` overloads of the `ensure.runtime` table helpers are marked `@deprecated`.
