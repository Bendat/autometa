---
"@autometa/project": patch
---

`loadProject` and `loadProjectSync` now raise AM1002 (a `ProjectError`, exit code 3, config path in the message, original error as `cause`) when the config file throws while loading, so the Vitest plugin, the Jest transformer and the Playwright loader report it the same way as the CLI. An error that already carries an `AM` code is passed through, so a re-thrown `ProjectError` is not wrapped twice.
