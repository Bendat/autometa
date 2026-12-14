---
"@autometa/http": minor
---

In a check, an untagged doc string that is valid JSON is now read as JSON. `Then the response matches:` and `Then the response contains:` (and a mapped check's `#(docString)`) used to compare `true` with the text `true`, so a body that is a boolean, a number or `null` needed `"""json`. Now `true`, `false`, `null`, a number, a quoted string, an object and an array each mean their value with no tag. Text that is not valid JSON is still text, a doc string tagged with another media type (`"""text`) is still text, and a doc string that opens with `{` or `[` still has to be valid JSON. When a doc string read as text fails against a JSON body, the failure now says so and says to tag it `json`.

Request bodies are unchanged: `Given the request body is:` sends an untagged `true` as the text `true`. A feature that checked a text body `true` or `42` with an untagged doc string must now tag the doc string `"""text`; a feature that tagged a scalar doc string `json` needs no change and can drop the tag.
