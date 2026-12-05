---
"@autometa/cli": minor
---

`autometa run` writes the plan's recorded bindings into the definitions manifest it writes after its preflight, so every Vitest, Jest and Playwright worker runs the definition the plan bound each step to instead of matching it again. The standalone runtime is handed the preflight's model, bindings included, and runs them too. `--no-preflight`, `--dry-run` and a preflight that left a file half-loaded still write a static manifest with no bindings, and workers match as before.
