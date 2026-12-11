---
"@autometa/project": patch
---

A RegExp step's id now includes its flags. `/^the menu$/` and `/^the menu$/i` match different text, so they are two steps with two ids. Before, the id came from the source alone: the flagged step was numbered as a repeat (`-2`) of the flagless one, so its id changed with registration order. A flagless RegExp and a Cucumber expression keep the id they had. A RegExp with flags gets a new id. The duplicate check (AM2107) already told the two apart, and still does.
