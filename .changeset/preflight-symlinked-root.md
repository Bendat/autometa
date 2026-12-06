---
"@autometa/project": patch
---

The preflight now recognises the loader's import-cycle failure (AM1110) in a project opened through a symlinked folder, such as one under macOS's `/tmp`. The project root is resolved through symlinks before it is compared with the stack's real paths, so these projects no longer stop with AM1109.
