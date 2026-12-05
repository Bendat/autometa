---
"@autometa/scopes": patch
---

Step and hook source capture no longer depends on folder names. A frame whose file carries an inline source map is mapped back to the user's file wherever it lives (a custom `--cache-dir` or `AUTOMETA_CACHE_DIR` included; each file is read at most once), and Autometa's own frames are recognised by the owning package (`@autometa/scopes`, `@autometa/runner`) rather than by `packages/scopes` and `packages/runner` folder names, so a project with folders of those names is no longer mis-attributed. Removes the unreleased `isMappedBundlePath` export.
