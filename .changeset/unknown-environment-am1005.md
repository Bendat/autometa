---
"@autometa/config": patch
"@autometa/cli": patch
---

An environment the config does not define (`-e staging` with no `environments.staging`) is now `AM1005`, the error the registry always named for it, and exits `2` for every command that loads the config. The message lists the defined environments and suggests the closest one for a typo: `AM1005 Unknown environment "stagin". Did you mean "staging"? Defined environments: default, staging.` `run` and `list` used to print a stack trace for it (`run` exited `1`), and `steps` and `verify` reported it as a load error (`AM1109`, exit `3`).
