---
"@autometa/suite-tree": patch
"@autometa/env": patch
---

`attach(name, bytes)` on the world now masks a `.secret()` value in bytes that decode as UTF-8, and in the attachment's name. Before, bytes went to the Messages stream as base64 with the secret in them. The bytes stay bytes, and bytes that are not text (an image) are written as given, as in the HTTP capture. `@autometa/env` exports `redactBytes` for this.
