---
"@autometa/assertions": patch
"@autometa/messages": patch
"@autometa/report": patch
---

A failed assertion's record says `failure.lossy` when a limit on members, depth or size left part of `expected` or
`actual` out. The report then keeps the error's own comparison, and never draws a diff of two sides that read the same.
