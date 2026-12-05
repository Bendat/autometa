---
"@autometa/cli": minor
---

`autometa run` writes a definitions manifest whenever its preflight ran, and a static one under `--no-preflight`, `--dry-run` or a preflight that could not finish. The preflight's model is written as it is, so no step file is imported a second time. `runPreflight` returns that `model`, and `prepareRunManifest` takes it. A manifest is written even when the preflight left a file half-loaded, but then it is static, because that file's definitions are unknown. With `--format messages`, the standalone runtime names steps and hooks by the project model's ids, as the executor reports them (`buildCatalogue` takes an `ids` map).
