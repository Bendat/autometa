---
"@autometa/cli": patch
---

`autometa steps` and `autometa verify` now refuse a feature path typed on the command line that does not exist, as `autometa run` already does: AM1207, exit code 2, naming every missing path. `steps` checks it before the config loads, and under `--json` prints it in `diagnostics`; `verify` reports it as an error of the `parse` stage, which blocks the later stages. A glob that matches no file is still a pattern, not a path, and keeps AM1205.
