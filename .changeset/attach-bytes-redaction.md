---
"@autometa/suite-tree": patch
"@autometa/env": patch
---

`attach(name, bytes)` on the world now masks a `.secret()` value in the bytes, and in the attachment's name. Before, bytes went to the Messages stream as base64 with the secret in them. The bytes stay bytes: they are searched for the secret as the text it is written in (as written, URL-encoded, base64) and the match is replaced with the mask's bytes, whether or not the bytes are valid UTF-8. A byte order mark and every byte outside a match are kept. A secret stored in another encoding (UTF-16, compressed or encrypted data) is not found. `@autometa/env` exports `redactBytes` for this.
