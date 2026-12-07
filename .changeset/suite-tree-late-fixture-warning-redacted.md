---
"@autometa/suite-tree": patch
---

The AM2515 process warning for a fixture that finished after its scope ended, and whose cleanup failed, now masks registered secrets like every other error that leaves a fixture. Its text could hold a `.secret()` value from the cleanup's error.
