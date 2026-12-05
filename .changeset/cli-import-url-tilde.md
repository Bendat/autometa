---
"@autometa/cli": patch
---

Step files load from folders whose path contains `~`, such as a Windows short-name temp folder (`C:\Users\RUNNER~1\...`). The CLI imported them by a `file:` URL that wrote `~` as `%7E`, which Vite's module runner did not decode, so a run inside Vitest failed with AM1109 ("Does the file exist?").
