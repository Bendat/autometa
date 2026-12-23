---
"@autometa/cli": patch
---

Two layouts where files sit outside the project folder now run. With `AUTOMETA_CACHE_DIR` (or `--cache-dir`) outside the project, the compiled config and step files find the packages of every `node_modules` the project sees, not only the nearest one, so a project whose Autometa is installed in a workspace folder above it no longer stops with AM1002 "Cannot find module". And the standalone runtime names step files correctly when the bundle is written through a link (a `node_modules` that is a symlink, or a temp folder on macOS): it no longer stops with AM1010 "the manifest is stale", and a failed step points at your file.
