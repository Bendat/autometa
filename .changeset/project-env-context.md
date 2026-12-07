---
"@autometa/project": minor
---

A loaded project gives a suite tree its env context (the project root, the profile and the config's `env` block), so `world.env` reads the project's `.env` files whatever the host's working folder is. The plan reports AM2523 when a node's `requires` names a requirement set the config does not define, and warns (AM2526) when a requirement set lists a key the node's env does not declare, at any depth of a nested `allOf` or `anyOf`. `AM2523` and `AM2526` are exported beside `AM2519`.
