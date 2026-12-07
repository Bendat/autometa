---
"@autometa/project": minor
---

Planning a suite tree warns (AM2519, a new diagnostic code, exported as a constant like AM2504 and AM2506) when a fixture's factory text mentions a name that its own layer overrides, which would fail with AM2518 when the fixture is first read.
