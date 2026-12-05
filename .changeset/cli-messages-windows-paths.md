---
"@autometa/cli": patch
---

`--format messages` leaves out definitions that lie outside the project root on Windows too: backslash separators and absolute paths on another drive are recognised, and a definition kept inside the project is written with forward slashes.
