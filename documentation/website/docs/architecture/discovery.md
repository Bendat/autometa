---
sidebar_position: 3
---

# Step discovery & module loading

Most “it works / it doesn’t work” issues in Autometa come down to *what got imported* (and in what order). This page explains how the runtime discovers your steps, parameter types, support modules, and (in monorepos) which step environment applies to a given feature.

## Root module load order (CLI / standalone)

When you run via `autometa run --standalone`, the CLI loads modules in a predictable order:

```mermaid
flowchart TD
  Config["autometa.config.ts"] --> Roots["roots.*"]
  Roots --> PT["roots.parameterTypes"]
  PT --> Support["roots.support"]
  Support --> Hooks["roots.hooks"]
  Hooks --> App["roots.app"]
  App --> Steps["roots.steps"]
```

This is why splitting “polyfills / setup” from “step registration” is useful: it lets you ensure types, globals, and listeners exist before any steps are registered.

The order is the project's, and every runner follows it: `events`, then the support roots above, then `roots.steps`, each group sorted by path. Support roots load for every feature, so a file in `roots.support` that registers steps, hooks or parameter types is seen under Vitest, Jest and Playwright as it is under the standalone runtime. The standalone runtime bundles all of these files first, and runs a file when a feature that can see it is registered. With `stepScoping: "scoped"` a feature on the `api` group runs the root's step files and the `api` group's, and never a sibling group's; with `"global"` every step file runs for every feature. A step file that no feature can see never runs. See [the standalone runtime](./running-without-the-cli.md#the-standalone-runtime).

### A support root, end to end

A support file registers on the project's steps environment, so its steps, hooks and parameter types are there before the first scenario runs, under Vitest, Jest, Playwright and the standalone runtime alike:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    runner: "vitest", // or "jest", "playwright"; the same files load
    roots: {
      features: ["features"],
      steps: ["steps/root.steps.ts"],
      support: ["support-steps"],
    },
  },
});
```

```ts title="support-steps/extra.steps.ts"
import { Given } from "../steps/root.steps";

Given("the audit log is open", () => openAuditLog());
```

```gherkin title="features/audit.feature"
Feature: Audit log

  Scenario: A support root's steps are registered
    Given the audit log is open
```

The conformance kit's `resolution/support-root` case is this project, and it passes under every runner.

### Roots that overlap

A file can match more than one root. Each file is listed once in the load order above, at its first place, with one exception: **the `steps` list keeps every file the steps root matches**, whichever root matched it first. Which step files a feature can see is decided from that list, and the support roots load for every feature under every runner (the standalone runtime, Vitest, Jest and Playwright). The `steps` list still keeps every file the steps root matches, so a step file that an earlier root also matched stays a step file of its node and is imported when a feature on that node needs it.

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features"],
      // `app` lists everything under src, so src/steps/defs.ts is a support file too...
      app: ["src"],
      // ...and the steps root still lists it, so a native runner imports it for the features that see it.
      steps: ["src/steps"],
    },
  },
});
```

The Playwright loader skips test files (`*.spec.*`, `*.test.*`) and anything under `node_modules` that a **folder or glob** root finds, because those are not step definitions. A file the root **names** is always a step file: `steps: ["node_modules/@org/steps/index.js"]` loads it, and so does `events: ["node_modules/@org/events/index.ts"]`.

## How steps are discovered

Autometa expects your step entrypoint modules to export a `stepsEnvironment` (built via `CucumberRunner.builder().steps()`), and for your step modules to be imported for side effects.

### Function steps (register on import)

With function steps, importing the module is what registers phrases:

- `Given("...", handler)` runs at import time.
- This is why `roots.steps` must include either the folder containing your step modules, or a single file that imports them.

### Decorator steps (metadata + discovery)

With decorator steps, classes/methods are decorated, and the runner collects metadata:

- You decorate methods (`@Given("...")`) instead of calling `Given("...")` directly.
- The step modules still need to be imported, so the classes are evaluated and metadata exists.
- Your `stepsEnvironment` creation is still the “anchor” export that runners and the CLI discover.

## Selecting a step environment (groups/modules)

In a flat suite you usually have a single `stepsEnvironment`.

In a group-based suite (monorepo style), you can export multiple environments—one per app/API—by using `CucumberRunner.builder().group("<group>")` (or `.derivable().group(...)`).

```mermaid
flowchart LR
  Feature["Feature file path / @scope tag"] --> GroupModule["Resolve group/module scope"]
  GroupModule --> Env["Pick matching stepsEnvironment (by group)"]
  Env --> Run["Execute steps + hooks"]
```

For the concrete layout and config model, see [Getting Started → Monorepos](../getting-started/monorepos.md) and [Reference → CLI](../reference/cli.md).

The rules that pick the node and the visible steps (file to node, feature to node, `@scope` tags, visibility, ranking) are written out, with output for a small project, in [How Autometa decides what runs](./how-autometa-decides-what-runs.md). Their functions are in the [project API reference](../reference/project-api.md).

### Overriding scope with tags

When `modules.stepScoping` is enabled, feature files can explicitly select scope using a tag:

```
@scope(backoffice:reports)
Feature: Reports
```

Supported forms:

- `@scope(group)` to assign the feature to a group (useful for hoisted features)
- `@scope(group:module/submodule)` for a specific module path

This is especially useful for “hoisted” features that live outside any specific group root.

Hoisted scoping behavior is configurable via `modules.hoistedFeatures.scope`:

- `"tag"` (default): hoisted features require `@scope(...)`
- `"directory"`: infer scope from the feature’s directory under `roots.features`

Note: `@scope(<group>)` does not intentionally downgrade a feature that already lives under a module directory; path-based module inference still applies.
