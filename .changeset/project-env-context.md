---
"@autometa/project": minor
---

A loaded project gives a suite tree its env context (the project root, the profile and the config's `env` block), so `world.env` reads the project's `.env` files whatever the host's working folder is. The plan reports AM2522 when a node's `requires` names a requirement set the config does not define.
