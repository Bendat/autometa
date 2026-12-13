---
"@autometa/project": minor
---

The conformance kit can select the projects whose outcome depends on the platform. `ConformanceProject.platformDelta` marks them with a reason, and `selectConformanceProjects()` returns every project, or only the marked ones when `AUTOMETA_CONFORMANCE=platform` (`CONFORMANCE_ENV` names the variable). A host differential that iterates the selection runs the platform delta on a Windows runner and everything on Ubuntu.
