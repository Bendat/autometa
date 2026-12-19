---
"@autometa/http": minor
---

In a check, an untagged doc string that is valid JSON is now read as JSON, unless the response body is text (a string from a `text/*` or XML response, D-163): then it is compared as text, so a `text/plain` body `true` still matches an untagged `true`. `Then the response matches:` and `Then the response contains:` (and a mapped check's `#(docString)`) used to compare `true` with the text `true`, so a body that is a boolean, a number or `null` needed `"""json`. Now `true`, `false`, `null`, a number, a quoted string, an object and an array each mean their value with no tag. Text that is not valid JSON is still text, a doc string tagged with another media type (`"""text`) is still text, and a doc string that opens with `{` or `[` still has to be valid JSON. When a doc string read as text fails against a JSON body, the failure now says so and says to tag it `json`; when one read as JSON fails against a text body, it says the body is text and says to tag the doc string `text` or write a JSON string in quotes.

Request bodies are unchanged: `Given the request body is:` sends an untagged `true` as the text `true`. A feature that tagged a scalar doc string `json` to check a JSON response needs no change and can drop the tag. A feature that checked a text response with an untagged doc string needs no change.
