---
"@autometa/suite-tree": patch
"@autometa/executor": patch
"@autometa/cli": patch
---

Part of performance mode (`autometa perf`, landing in stages): internal seams for a load, with no change to an
ordinary run. The suite tree keeps a store per virtual user and says which fixture or hook a failed tear-down
belonged to; the executor lets two runs of one scenario be open in one process; the cli's standalone run shares its
set-up. The suite tree's shared epoch moves to version 2, so a process that loads two copies of `@autometa/suite-tree`
from different releases is refused with AM1021 rather than failing a fixture's cleanup.
