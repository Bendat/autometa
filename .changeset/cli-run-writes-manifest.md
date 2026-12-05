---
"@autometa/cli": minor
---

feat(cli): `autometa run` writes a project manifest and hands it to Vitest, Jest and Playwright

Before it starts a native runner, `autometa run` loads the project once, writes a static manifest (`autometa.project/v1`) to `<cache folder>/manifests/<rev>.json`, and starts the runner with `AUTOMETA_MANIFEST` set to it. Every worker reads the same project instead of resolving it again. The manifest records the profile (`-e`), the tag filter (`--tags` over `AUTOMETA_TAGS` over the config) and the selection (`-g`, `-m`, paths), so each combination gets its own file.

- An `AUTOMETA_MANIFEST` you set yourself is left alone.
- No manifest is written for `--standalone`, when no native runner is found, or in `--watch` mode.
- If the manifest cannot be written, `AM1013` is a warning and the runner resolves the project itself.
- The CLI's own cache-folder code is gone: it uses `resolveProjectCacheDir` from `@autometa/project`, so the manifest lands where `getProject` and the docs expect. The folder is unchanged.
