---
"@autometa/config": minor
"@autometa/project": minor
"@autometa/report": minor
"@autometa/cli": minor
---

Groups and modules can have a display title (D-183). A group written under `modules.groups` takes `title`, and so does a module written as `{ name, title }`. `modules.titles` titles any group or module by its id, discovered ones included: `titles: { "pos-orders": "POS Orders", "pos-orders/receipts": "Receipts" }`. The report, the text of `autometa list` and `autometa steps` show the title. Ids, tags, `-g`, `-m` and history keys keep the name, and a node with no title shows its name as written. A `modules.titles` key that names no group or module is the new config error AM1026.
