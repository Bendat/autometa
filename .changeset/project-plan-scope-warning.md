---
"@autometa/project": minor
---

Planning a suite tree warns (AM2531, a new diagnostic code, exported as a constant like AM2519) when a fixture's factory, or a process hook, names a fixture of a narrower scope. The run refuses that read with AM2513 when it happens, so the plan-time warning is the early form of it (D-99).
