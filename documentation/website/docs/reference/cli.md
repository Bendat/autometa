---
sidebar_position: 3
---

# CLI Reference

The `@autometa/cli` package provides the `autometa` command-line tool for running your tests.

## `autometa run`

Executes your feature files.

```bash
autometa run [options] [patterns...]
```

### Arguments

- `patterns`: Optional glob patterns to filter which feature files to run. If omitted, it uses the `roots.features` from your configuration.

### Options

| Option | Description |
| --- | --- |
| `--config <path>` | Path to the configuration file (overrides discovery). |
| `-e, --environment <environment>` | Select a named environment from `environments` in your config. |
| `-g, --group <group>` | Filter module groups to include (affects module/step loading; patterns are not auto-scoped). Repeatable. |
| `-m, --module <module>` | Filter modules to include (by id or unambiguous suffix; affects module/step loading; patterns are not auto-scoped). Repeatable. |
| `-t, --tags <expression>` | Cucumber tag expression selecting which scenarios run (for example `"@smoke and not @slow"`). Overrides `test.tagFilter` and the `AUTOMETA_TAGS` / `CUCUMBER_FILTER_TAGS` environment variables. See [Tag filtering](#tag-filtering). |
| `--dry-run` | Resolves every step of every selected scenario without running step handlers or hooks. Undefined and ambiguous steps are reported with `file:line` (plus "did you mean" suggestions) and the command exits non-zero. See [Dry run](#dry-run). |
| `--watch` | Runs in watch mode. Only supported when using a native runner (Jest/Vitest). |
| `--standalone` | Forces the use of the built-in CLI runtime, bypassing Jest/Vitest even if configured. |
| `--verbose` | Enables verbose logging. |
| `--cache-dir <dir>` | Directory for the Autometa cache (defaults to `node_modules/.cache/autometa` when available). |
| `--handover` | Pass args after `--` directly to the detected native runner (vitest/jest/playwright). |

### Tag filtering

Select scenarios with a [Cucumber tag expression](https://cucumber.io/docs/cucumber/api/#tag-expressions):

```bash
autometa run --tags "@smoke and not @slow"
autometa run -t "(@api or @contract) and not @wip"
```

The expression is resolved with this precedence (highest first):

1. `--tags` / `-t`
2. `AUTOMETA_TAGS` environment variable
3. `CUCUMBER_FILTER_TAGS` environment variable (accepted for parity with v0 and other Cucumber tooling)
4. `test.tagFilter` from `autometa.config.ts`

Blank values are ignored. The override is applied where the configuration is resolved (`@autometa/config`), so it works the same in the standalone runtime and in the Vitest, Jest and Playwright integrations. The CLI forwards `--tags` to the spawned native runner as `AUTOMETA_TAGS`; you can also set the environment variable yourself and invoke `vitest`, `jest` or `playwright` directly. Scenarios that do not match are skipped.

:::note
When using Jest, the transformer cache key includes `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` and `AUTOMETA_DRY_RUN`, so changing them does not reuse stale compiled features.
:::

### Dry run

`autometa run --dry-run` loads your configuration, steps, parameter types and features exactly like a normal run, then resolves every step of every scenario (respecting the tag filter) **without invoking any step handler, hook or lifecycle event**. No worlds are created and no application code runs.

- Steps with no matching definition are reported as `Undefined step at features/login.feature:12:5`, with the closest registered expressions ("Did you mean").
- Steps matched by more than one definition are reported as `Ambiguous step ...`, listing every candidate and where it is defined.
- The exit code is non-zero when any undefined or ambiguous step is found.

It works with the standalone runtime and with the Vitest, Jest and Playwright integrations. For native runners the CLI sets `AUTOMETA_DRY_RUN=1` for the spawned process; the executor reads it when registering scenarios. Because resolution happens inside the runner, a dry run still starts the runner (it just never executes scenarios). In the standalone summary, scenarios that resolve cleanly are counted as pending with the reason "dry run".

The normal runtime "No step definition matched" error also lists the closest registered expressions.

### Groups & Modules

Autometa can model monorepo-style suites using **groups** (e.g. apps) and **modules** (e.g. use-cases/bounded contexts).

- **Groups** select which step environments (world + app) are eligible to run a feature (via `CucumberRunner.builder().group("...")`).
- **Modules** are an optional config feature (`modules.relativeRoots`) that expands roots and allows targeted runs via `-m/-g`.
  - See [Getting Started → Monorepos](../getting-started/monorepos.md) for recommended layouts.

Module selectors accepted by `-m`:

- Exact: `<group>/<modulePath>` or `<group>:<modulePath>` (deep paths supported)
- Suffix: `<modulePath>` (must be unambiguous; use `-g` to disambiguate)

Feature scoping for step visibility (when `modules.stepScoping: "scoped"`):

- Features under a group/module directory are scoped by their file path.
- Hoisted features can opt into a scope via `@scope(<group>:<modulePath>)` (example: `@scope(backoffice:reports)`).
  - Hoisted scoping behavior is configurable via `modules.hoistedFeatures.scope`:
    - `"tag"` (default): hoisted features require `@scope(...)`
    - `"directory"`: infer scope from the feature’s directory under `roots.features`
  - `@scope(<group>)` assigns the feature to the group, but does not intentionally downgrade a module-inferred scope for features already under a module directory.

### Examples

Run all features:
```bash
autometa run
```

Run specific features:
```bash
autometa run "features/user/*.feature"
```

Run in watch mode (with Vitest/Jest):
```bash
autometa run --watch
```

Force standalone mode:
```bash
autometa run --standalone
```

Run only scenarios matching a tag expression:
```bash
autometa run --tags "@smoke and not @slow"
CUCUMBER_FILTER_TAGS="@smoke" autometa run
```

Check every step resolves without running anything:
```bash
autometa run --dry-run
```

Select an environment:
```bash
autometa run -e staging
```

Run a group:
```bash
autometa run -g backoffice
```

Run a module (unambiguous suffix):
```bash
autometa run -g backoffice -m reports
```

Run a deep module (exact id):
```bash
autometa run -m backoffice:orders:cancellations
```

Forward Playwright args to the native runner:
```bash
autometa run --handover -- --project=api --headed
```

### Config discovery, global installs, and custom names

The CLI locates your config by searching upward from the current directory for:

- `autometa.config.{ts,mts,cts,js,mjs,cjs}`
- `autometa.<name>.config.{ts,mts,cts,js,mjs,cjs}` (e.g. `autometa.e2e.config.ts`)

This works well with globally installed CLIs or when you run from a subfolder. Use `--config` to point at a specific file when you keep multiple configs.

### Runner detection and modes

If `runner` is not explicitly set (or set to `auto`-like behavior), the CLI detects a native runner based on project files:

- Vitest: presence of `vitest.config.*`
- Jest: presence of `jest.config.*`
- Playwright: presence of `playwright.config.*`

Modes:

- Default ("native"/"auto"): delegate to the detected runner when available
- `--standalone`: use the built-in runtime regardless of native runner presence

### Cache directory configuration

The CLI compiles TS modules (e.g., configs) into a cache directory. Defaults:

- `node_modules/.cache/autometa` when `node_modules` is present
- OS cache fallback otherwise

You can override via environment variables:

- `AUTOMETA_CACHE_DIR` – absolute or relative path to use as the cache dir
- `AUTOMETA_HOME` – base directory; the CLI writes a `cache/` subfolder under it
