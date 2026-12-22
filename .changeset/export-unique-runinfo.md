---
"@autometa/autometa": minor
---

`RunInfo` and `Unique`, the types of the world's `run` and `unique`, are exported from `@autometa/autometa` (they were only in `@autometa/suite-tree`), so `import type { RunInfo, Unique } from "@autometa/autometa"`, as the unique test data guide writes it, compiles. A test keeps every name of the package's suite-tree module exported from its root.
