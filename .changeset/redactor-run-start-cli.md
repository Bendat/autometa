---
"@autometa/cli": patch
---

`autometa run` registers the secret-looking `process.env` variables with the redactor when the run starts, not only when `--format messages` is on, so errors on the console are masked in every run. `--format messages` no longer registers them itself.
