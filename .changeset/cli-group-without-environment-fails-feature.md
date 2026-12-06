---
"@autometa/cli": minor
---

Under `stepScoping: "scoped"`, `autometa run --standalone` no longer stops the whole run when a group's feature finds no steps environment for its group (D-63). That feature fails, naming the node and the groups that have an environment, and the other features run, as under Vitest, Jest and Playwright. A feature that cannot be placed (`AM2108`) still stops the run with exit code 2.
