---
"@autometa/suite-tree": patch
---

`unique` ids carry a nine-character process text instead of five, so a worker number that a host starts again many
times in one run can no longer give two of its processes the same ids (five characters collided at 200 restarts).
