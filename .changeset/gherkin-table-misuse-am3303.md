---
"@autometa/gherkin": patch
---

`DataTable` accessor misuse (an index outside the table, a missing or repeated header, a bad `subTable` range, `rowsHash()` on a table that is not two columns wide) now throws a `StepDataError` with code `AM3303`, instead of a plain `RangeError` or `Error`. The out-of-range message gives the valid rows and columns with an en dash: `AM3303: cell(5, 0) is outside the table: it has 4 rows (0–3; row 0 is the header) and 3 columns (0–2).`
