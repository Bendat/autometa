---
"@autometa/http": patch
---

A failed check no longer prints, in `Expected:`, `Received:` or its diff, a value that a `mask` hides by field or header
name, including what the check expected there when nothing was received. Both sides show `‹masked›`, and when that value is what differed the failure says so without it
(`a masked field differs: $.token`). This covers body, message, attribute and header checks, base64 under `data` or
`data_base64`, and the failures of a mapped check's own `check` function. A failure held inside another (`ensure.eventually`, `ensure.all`, `toThrow`, an error's `cause`) is masked the same way. A table column is masked by the field its heading reads, so `Access Token` follows `accessToken`. A value expected under a name a mask could reach from anywhere in a body is also taken out of the finished words, so some such values now read `‹masked›` where the compared field was not the masked one.
