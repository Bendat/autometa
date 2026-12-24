---
"@autometa/messages": minor
"@autometa/cli": minor
---

A load-summary record keeps each step's eight operations with the most time, and any operation a threshold names; the
rest fold into the step's `otherOperations` (how many, their calls and their time) and each bucket's `otherMs`
(D-217). A load whose steps call many operations keeps a small report, and every figure still adds up.
