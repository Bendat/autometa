---
"@autometa/cli": patch
---

fix(cli): give each project its own cache folder under a shared `node_modules`. Sibling packages in a monorepo that resolve the same `node_modules/.cache/autometa` no longer share one cache, so concurrent runs cannot clobber each other's compiled output. The cache is now `node_modules/.cache/autometa/<hash of project root>` in that case; `AUTOMETA_CACHE_DIR` and `AUTOMETA_HOME` are unchanged.
