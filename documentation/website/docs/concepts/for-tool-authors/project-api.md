---
title: "Project model API (@autometa/project)"
sidebar_label: "The project API"
description: "How @autometa/project finds the config, decides which node a feature runs on, loads a project and writes the manifest."
slug: /concepts/for-tool-authors/project-api
---

# Project model API (`@autometa/project`)

`@autometa/project` finds the config and, through its `/pure` entry, decides which node each feature runs on, which steps it sees and what a selection leaves in. It also loads a project (`loadProject`), writes and reads the manifest (`writeManifest`, `getProject`), and gives a test runner everything it needs to register one feature (`featureEntry`). The CLI's standalone runtime uses `featureEntry` to place each feature and pick its step files, as the Vitest, Jest and Playwright adapters do; editors, scripts and other tools can call the same functions.

```bash
pnpm add @autometa/project
```

| Entry | Holds |
| --- | --- |
| `@autometa/project` | config discovery (`findConfig`, `requireConfig`, `resolveProjectRoot`), the unknown-key check, `ProjectError`, `loadProject`, `writeManifest`, `readManifest`, the root-expansion helpers (`toGlobPatterns`, `toRelative`, `CODE_FALLBACK_GLOB`, `FEATURE_FALLBACK_GLOB`), and everything in `/pure` |
| `@autometa/project/pure` | the scope rules, `resolveProject`, `explain`, `planProject`, derived ids, selection. It reads no files and imports no Node module, so it also runs in a language server or a browser. |
| `@autometa/project/runtime` | what a runner adapter calls in a worker: `getProject`, `featureEntry`, `bind`, and the synchronous `getProjectSync` and `featureEntrySync` |
| `@autometa/project/tree` | the collector that reads step definitions out of the suite tree (`collectTreeDefinitions`, `isTreeProject`, `readTreeRegistry`) |
| `@autometa/project/testing` | the conformance kit: fixture projects and the checks every host must pass |

```ts
import { resolveProject, explain, formatExplanation } from "@autometa/project/pure";
```

The page [How Autometa decides what runs](../how-autometa-decides-what-runs.md) states the rules in words. This page is the function reference.

## `resolveProject(input, selection?)`

Builds the project model from data. It reads no files and runs no user code. It returns diagnostics in the model instead of throwing, except for a `--tags` expression that does not parse, which throws the parser's error.

```ts
import { resolveProject, type StepInput } from "@autometa/project/pure";

const step = (source: string, file: string): StepInput => ({
  keyword: "Given",
  expression: { kind: "cucumber", source },
  source: { file, line: 1 },
});

const model = resolveProject(
  {
    root: "/repo",
    config: {
      roots: { features: ["features", "src/groups"] },
      modules: {
        stepScoping: "scoped",
        groups: {
          "back-office": { root: "src/groups/back-office", modules: ["refunds"] },
          shop: { root: "src/groups/shop", modules: ["cart"] },
        },
      },
    },
    features: [
      {
        uri: "src/groups/back-office/refunds/refund.feature",
        name: "Refunds",
        scenarios: [
          { id: "s1", name: "Approve a pending refund", line: 4, kind: "scenario", tags: ["@smoke"] },
        ],
      },
    ],
    steps: [
      step("the service is up", "src/steps/common.steps.ts"),
      step("a refund is requested", "src/groups/back-office/refunds/refund.steps.ts"),
    ],
  },
  { groups: ["back-office"], tags: "@smoke" }
);
```

All paths are **relative to the project root, with forward slashes**. Features are given in discovery order and steps in registration order (the order the step files were loaded, then the order of the calls in each file); ties between equal-rank steps keep that order.

### Input

| Field | Meaning |
| --- | --- |
| `root` | The project root (the config's folder). Informational; it is stored in the model and left out of `rev`. |
| `config` | `modules` (`stepScoping`, `hoistedFeatures`, `groups`) and `roots.features`, the parts the rules read. Pass the resolved config; an `ExecutorConfig` fits. |
| `configFile` | Optional `{ path, hash }`, recorded in the model and folded into `rev`. |
| `features` | `{ uri, name, tags?, hash?, scenarios? }`. A scenario is `{ id, name, line, kind: "scenario" \| "outline", rule?, tags?, ruleTags?, examples?, steps? }`; `id` is the id the Gherkin parser gave it. `steps` is `{ keyword, written, text, line, background?, expansions?, expansionBlocks? }[]`, Background first; `planProject` needs it, and `loadProject({ definitions: true })` fills it. |
| `steps` | `{ keyword, expression: { kind: "cucumber", source } \| { kind: "regexp", source, flags }, source?: { file, line, column } }`. A step with no `file` belongs to the root. |

The second argument is the selection: `groups`, `modules`, `tags` and `paths`. A path is a feature file or a folder relative to the project root; expand globs first. `"."` names the project root, so it selects every feature, whatever else is listed.

### Output: `ProjectModel`

Plain data: `JSON.parse(JSON.stringify(model))` equals `model`.

```ts
model.schema;       // "autometa.project/v1"
model.rev;          // a short hash of the config hash, selection, scoping mode, features and steps
model.scoping;      // "scoped" | "global"
model.nodes;        // root first, then each group followed by its modules; a parent always before its children
model.features;     // every feature, placed and marked selected or not
model.steps;        // by derived id, in registration order
model.diagnostics;  // AM1201 to AM1205 and AM2108 (AM1010, AM1011 and AM1018 are raised by the runtime, never stored)
model.bindings;     // only in a manifest `autometa run` wrote after its preflight: the recorded bindings, below
```

A node:

```jsonc
{
  "id": "back-office/refunds",
  "kind": "module",
  "name": "refunds",
  "parent": "back-office",
  "selected": true,
  "dir": "src/groups/back-office/refunds",
  "files": {
    "steps": ["src/groups/back-office/refunds/refund.steps.ts"],   // files that register steps for this node
    "features": ["src/groups/back-office/refunds/refund.feature"]  // features that run on it
  },
  "own": { "steps": ["3f9a1c0b7d22"] },                                  // registered in the node's own folder
  "visible": { "steps": ["3f9a1c0b7d22", "81c0e4a95b10"] }               // what a feature on it can use, most specific first
}
```

A feature:

```jsonc
{
  "uri": "src/groups/back-office/refunds/refund.feature",
  "name": "Refunds",
  "tags": [],
  "node": "back-office/refunds",
  "nodeOrigin": "path",          // "path" | "hoisted-directory" | "scope-tag" | "root"
  "selected": true,
  "scenarios": [
    { "id": "5ad2c1e3f0b8", "name": "Approve a pending refund", "line": 4, "kind": "scenario",
      "tags": ["@smoke"],        // the feature's, the rule's and the scenario's tags together
      "selected": true,
      "steps": [                 // only on a model loaded with definitions; Background steps first
        { "keyword": "Given", "written": "Given", "text": "a lapsed contract", "line": 5 },
        { "keyword": "Step", "written": "And", "text": "a <size> refund", "line": 6,
          "expansions": ["a small refund", "a large refund"],   // an outline step: each distinct example text
          "expansionBlocks": [[0], [1]] }                       // and the Examples blocks (0-based) that give each
        // `"expansionsTruncated": true` when there are more than 25 distinct texts and `expansions` is a sample
      ] }
  ]
}
```

Under `stepScoping: "global"` (or with no groups declared), every node's `visible.steps` is the whole step list in registration order.

### What the model leaves out

The model holds nodes, features, scenarios, steps, hooks, selection, the resolved config (`config.data`, JSON with no functions), the lists of files each root expands to (`files`), the profile and diagnostics. Parameter types are not in the model: the registry that holds them is opaque, so the model cannot list them. Fixtures and env are not in the model yet.

### Selection

```ts
const all = resolveProject(input);
const shopOnly = resolveProject(input, { groups: ["shop"] });
const oneModule = resolveProject(input, { modules: ["back-office:refunds"] });
const smoke = resolveProject(input, { tags: "@smoke and not @slow" });
const intersect = resolveProject(input, { groups: ["shop"], paths: ["src/groups/shop/cart"] });

shopOnly.features.map((f) => [f.uri, f.selected]);   // nothing is removed, only marked
```

A selection that cannot work is reported, not thrown:

```ts
const bad = resolveProject(input, { groups: ["ghost"] });
bad.diagnostics.map((d) => d.code);   // ["AM1201", "AM1205"]
```

| Code | Severity | Meaning |
| --- | --- | --- |
| `AM1201` | error | Unknown group in `groups`. The message lists the declared groups. |
| `AM1202` | error | Unknown module in `modules`. The message lists the declared module ids. |
| `AM1203` | error | A module suffix matches more than one module. The message lists the candidates. |
| `AM1204` | warning | An explicit path is entirely outside the selected groups and modules. |
| `AM1205` | warning | The selection matches no scenarios. |
| `AM2108` | error | A directory-scoped feature implies a group or module the config does not declare while `hoistedFeatures.strict` is on, or a `@scope` tag names a group that is not declared. The plan places the feature on the root, and a run fails that feature (the other features run), under every runner. |
| `AM2108` | warning | A `@scope` tag names a module that is not declared. The feature runs on its nearest declared ancestor. |

Diagnostics have `code`, `severity`, `message`, and, where they apply, `uri` (the feature or path) and `node`.

## Windows

Paths may use either slash and may start with a drive (`C:\repo`, `c:/repo`). Every function turns them into forward slashes, and the model's own paths (`uri`, `dir`, `source.file`) are always relative to the project root with forward slashes. On Windows, folder and drive names are compared ignoring case, as Windows does: a group root written `c:/repo/src/shop` matches files under a project root `C:\repo`. Module names stay case-sensitive. The behaviour follows `process.platform`; set `platform: "win32"` (or `"linux"`) in the config you pass to `createScopeIndex` or `resolveProject` to choose it, for example to test Windows behaviour on another machine.

## `explain(model, uri)`

Answers "why does this feature run on this node, and which steps does it see?". Returns `undefined` for a `uri` the model does not hold.

```ts
import { explain, formatExplanation } from "@autometa/project/pure";

const why = explain(model, "src/groups/back-office/refunds/refund.feature");

why?.node;        // { id: "back-office/refunds", kind: "module", name: "refunds" }
why?.nodeOrigin;  // "path"
why?.reason;      // 'Its file is in "src/groups/back-office/refunds", the folder of module "back-office/refunds".'
why?.visible;     // StepDef[], most specific first: the order they are tried in
why?.hidden;      // [{ step, definedOn, reason }]: steps the feature cannot use. Empty under "global" scoping.
why?.diagnostics; // findings about this feature (AM2108)

console.log(formatExplanation(why!));
```

```text
src/groups/back-office/refunds/refund.feature runs on module "back-office/refunds".
  Its file is in "src/groups/back-office/refunds", the folder of module "back-office/refunds".
  Step scoping is on: it sees steps from its own node and the nodes above it.

Steps it sees, in the order they are tried (3):
  Given "a refund is requested"  [back-office/refunds]  (src/groups/back-office/refunds/refund.steps.ts:1)
  Given "an admin signs in"  [back-office]  (src/groups/back-office/auth.steps.ts:1)
  Given "the service is up"  [root]  (src/steps/common.steps.ts:1)

Steps it does not see (1):
  Given "a shopper adds {int} items"  [shop/cart]  (src/groups/shop/cart/cart.steps.ts:1)
    Defined on "shop/cart", which a feature on "back-office/refunds" does not see.
```

## `planProject(model, options?)`

Binds every step of every selected scenario to a step definition, or says why it cannot, and checks the definitions themselves. It is pure: it reads the model, runs no user code, and takes milliseconds. `autometa steps` is built on it.

The model needs step definitions and step text, so load the project with `definitions: true`:

```ts
import { loadProject, resolveLoadedProject, planProject } from "@autometa/project";

const loaded = await loadProject({ cwd: process.cwd(), definitions: true });
const model = resolveLoadedProject(loaded, { groups: ["back-office"], tags: "@smoke" });
const plan = planProject(model, { live: loaded.live });   // `live` is optional, see below

for (const finding of plan.diagnostics) {
  console.log(`${finding.code} ${finding.severity}: ${finding.message}`);
}
```

The plan is for the selected scenarios only: `-g`, `-m`, `--tags` and paths narrow it the way they narrow `run`. A runnable example on data, so it needs no project on disk:

```ts
import { planProject, resolveProject, type StepInput } from "@autometa/project/pure";

const step = (source: string, file: string): StepInput => ({
  keyword: "Given",
  expression: { kind: "cucumber", source },
  source: { file, line: 3 },
});

const model = resolveProject({
  root: "/work/project",
  config: {
    roots: { features: ["src"] },
    modules: {
      stepScoping: "scoped",
      groups: {
        "back-office": { root: "src/groups/back-office", modules: ["refunds", "invoices"] },
        shop: { root: "src/groups/shop", modules: ["cart"] },
      },
    },
  },
  definitions: true,
  steps: [
    step("the service is up", "src/steps/common.steps.ts"),
    step("an admin signs in", "src/groups/back-office/auth.steps.ts"),
    step("an invoice is due", "src/groups/back-office/invoices/invoice.steps.ts"),
    step("a shopper adds {int} items", "src/groups/shop/cart/cart.steps.ts"),
    step("the audit log is empty", "src/groups/back-office/audit.steps.ts"),
  ],
  features: [
    {
      uri: "src/groups/back-office/refunds/refund.feature",
      name: "Refund",
      scenarios: [
        {
          id: "s1",
          name: "Approve a refund",
          line: 3,
          kind: "scenario",
          steps: [
            { keyword: "Given", written: "Given", text: "the service is up", line: 4 },
            { keyword: "Step", written: "And", text: "an admin signs in", line: 5 },
            { keyword: "Step", written: "And", text: "an invoice is due", line: 6 },
            { keyword: "When", written: "When", text: "the admin approves the refund", line: 7 },
            { keyword: "Step", written: "And", text: "a shopper adds 2 items", line: 8 },
          ],
        },
      ],
    },
  ],
});

const plan = planProject(model);
plan.scenarios[0]?.steps.map((entry) => `${entry.line} ${entry.status}`);
// ["4 bound", "5 bound", "6 out-of-scope", "7 undefined", "8 out-of-scope"]
```

`plan.diagnostics` then holds:

```text
AM2104 error: "And an invoice is due" (src/groups/back-office/refunds/refund.feature:6) is defined, but not where a feature on "back-office/refunds" can see it:
  - Given "an invoice is due" on "back-office/invoices" (src/groups/back-office/invoices/invoice.steps.ts:3)
Move the definition up to the shared parent or the root, or export it from there.

AM2101 error: No step definition matches "When the admin approves the refund" (src/groups/back-office/refunds/refund.feature:7), which runs on "back-office/refunds".

AM2103 error: "And a shopper adds 2 items" (src/groups/back-office/refunds/refund.feature:8) is defined, but not where a feature on "back-office/refunds" can see it:
  - Given "a shopper adds {int} items" on "shop/cart" (src/groups/shop/cart/cart.steps.ts:3)
Move the definition up to a node this feature's node is under, or put the feature under the node that defines it.

AM2109 info: Given "the audit log is empty" on "back-office" (src/groups/back-office/audit.steps.ts:3) is not used by any scenario.
```

### Outlines whose Examples blocks the selection only partly keeps

A tag on an `Examples` block counts, so `-t @smoke` keeps an outline with a `@smoke` block and a `@wip` block, and a run executes only the rows of the `@smoke` one. The model says which: an outline's scenario has `keptBlocks` (the zero-based indices of the Examples blocks the tag expression keeps; absent when every block runs), and each outline step's `expansionBlocks` lists, parallel to `expansions`, the blocks that give each text. The plan uses them (`rowsThatRun` gives the same split):

- **Resolution and diagnostics** for a selected outline cover only the rows that run. A step an excluded `@wip` row leaves undefined or ambiguous is not reported, in `autometa steps`, `autometa verify` and the preflight of `autometa run`.
- **Usage** still counts every row, so a definition that only an excluded row uses is not reported unused ([AM2109](../../reference/technical/error-codes.md#am2109)): `unused` is about the project, not the selection.
- **Recorded bindings** hold the rows that run. The texts of the rows it skipped are listed as `skipped` beside them (below).
- A scenario the selection does not run at all is recorded as before, every row.

A step with more distinct texts than the model keeps (25) is sampled across the Examples blocks, each block's first rows first, so a kept block is not crowded out by one that is not.

### The result: `ProjectPlan`

Plain data, like the model (`JSON.parse(JSON.stringify(plan))` equals `plan`).

| Field | Meaning |
| --- | --- |
| `schema`, `rev` | `"autometa.plan/v1"`, and the `rev` of the model the plan was made from |
| `definitions` | `false` when the model has no step definitions, so nothing could be matched |
| `wholeProject` | `false` when `-g`, `-m`, `--tags` or a path narrowed the project; `scenarios` and `usage` then cover the selection |
| `scenarios` | each selected scenario: `{ uri, scenario, name, line, node, steps }` |
| `usage` | by definition id, for the selected scenarios: `{ uses, blocked }`, the scenarios that run it and the scenarios whose step matches it only out of scope |
| `bindings` | the **recorded bindings**: by feature uri, then step line, the definition the step runs. Covers every feature of the project, selected or not. Present only when the model has definitions and every scenario carries its step text. See [Recorded bindings](#recorded-bindings) |
| `unused` | definitions on the selected nodes that no scenario of the project refers to, selected or not, so narrowing the selection never makes another group's step look unused. Empty when some scenario carries no step text. |
| `diagnostics` | the plan's findings, below. The model's own (AM1201 to AM1205, AM2108) stay in `model.diagnostics`. |
| `limits` | what this plan could not know, as sentences. Empty when it checked everything. |

A step in `scenarios[].steps` is `{ keyword, text, line, background?, status, ... }`. Its `status` is one of:

| Status | Meaning | Extra fields |
| --- | --- | --- |
| `bound` | exactly one definition wins | `step` (its id); `shadows`, broader definitions that also match; `steps` when the rows of an outline bind to different definitions |
| `undefined` | no definition matches ([AM2101](../../reference/technical/error-codes.md#am2101)) | |
| `ambiguous` | two or more definitions on the same node match ([AM2102](../../reference/technical/error-codes.md#am2102)) | `candidates`, in the order a run tries them; a run takes the first |
| `out-of-scope` | a definition matches, but not one this feature's node can see ([AM2103](../../reference/technical/error-codes.md#am2103), [AM2104](../../reference/technical/error-codes.md#am2104)) | `candidates`, the definitions that match |
| `unchecked` | the model has no step definitions | |

### Recorded bindings

`plan.bindings` is what a worker runs. `autometa run` copies it into the manifest it writes (`model.bindings`), and each worker executes the definition recorded for a step instead of matching the step again.

```ts
import { loadProject, planProject, resolveLoadedProject } from "@autometa/project";

const loaded = await loadProject({ definitions: true, mode: "introspect" });
const model = resolveLoadedProject(loaded);
const plan = planProject(model, { live: loaded.live });

console.log(plan.bindings?.["features/orders/refund.feature"]);
// {
//   4: { step: "3f9a1c0b7d21" },
//   5: { step: "a41c88e02f6d" },
//   6: { step: null },                                   // undefined or out of scope: nothing runs it
//   9: { rows: { "a small coffee is poured": "3f9a1c0b7d21", "a large coffee is poured": "81c0e4a95b10" } }   // an outline step whose rows differ
// }
```

| Entry | Means |
| --- | --- |
| `{ step: id }` | every example row of the line runs this definition |
| `{ step: null }` | none does: the step is undefined (AM2101) or out of scope (AM2103, AM2104), and fails as an undefined step has always failed |
| `{ rows: { text: id \| null }, skipped?: text[] }` | the rows of an outline step bind differently, by the step's text with the placeholders filled in. `skipped` names rows of an Examples block the selection excludes: they do not run, so nothing is bound. A worker that registers them knows they are not stale, and fails one that runs anyway with [AM1018](../../reference/technical/error-codes.md#am1018) |
| `{ unrecorded: true }` | an outline step with more distinct example texts than the model keeps (`MAX_EXPANSIONS`, 25: `expansionsTruncated` on the model's step). The plan only saw a sample of its rows, so it records nothing for the step and a worker matches it itself, as it always has |

A definition that ties with another at the same rank is recorded as the first registered, the one a run has always taken. The line is the step's line in the feature file; an outline's compiled rows keep the template's line, and a Background step has its own. A worker checks each recorded binding: a step line with none is [AM1010](../../reference/technical/error-codes.md#am1010), and a definition the scenario does not have, or one whose expression no longer matches the text, is [AM1018](../../reference/technical/error-codes.md#am1018). Nothing is ever matched a second time.

### How a step is matched

The rules are the ones a run uses, so a plan that binds a step is a run that finds it.

- **Keywords.** `And`, `But`, `*` and a keyword that is not English try every definition. `Given`, `When` and `Then` match only a definition registered with that same keyword, as the test builder compares them. So `Given("a thing", ...)` and `When("a thing", ...)` together are not ambiguous for `Given a thing`, but they are for `And a thing`.
- **Scope.** Only the definitions the feature's node sees (`node.visible.steps`) are candidates; a match elsewhere in the project is `out-of-scope`, not `undefined`. Under `stepScoping: "scoped"`, when several visible definitions match, the most specific node wins (module over group over root) and the others are recorded as `shadows`, which is how a group overrides a root step on purpose. Two matches on the same node are ambiguous.
- **Global scoping.** Under `stepScoping: "global"` nothing is ranked by specificity. A run offers the definitions of the feature's own node in the order the node's environment holds them (the node's own before the ones it inherits from the nodes above it) and takes the first that matches, so the plan does the same. With the live table the order is read from the tree itself, so a module's step wins over the group's step of the same text even when the group's file registered first. Without the live table the top-level folder stands in for the node and registration order for the order inside it. A definition outside the feature's chain is only tried after its own.
- **Parameter types.** With the live table, an expression is compiled against the parameter types of the node the feature runs on, not the one that registered the definition, so a root expression using `{drinkSize}` matches in a group whose node defines that type. A definition the feature cannot see is judged by its own node's types, so a step that only another group's definition matches is `out-of-scope` (AM2103), not `undefined`.
- **Outlines.** A step such as `Given a <size> coffee` is matched once per distinct example text (`Given a small coffee`, `Given a large coffee`), up to 25 texts per step. `example` on the result says which text failed. The step shows its worst row, but usage is the union of every row: a definition one row runs is not `unused` because another row is undefined, and a definition is counted once per scenario however many steps and rows refer to it.
- **Background.** A Background step is part of every scenario that runs it, so it is bound and counted in each, and reported once in `diagnostics`.
- **Expressions.** A Cucumber expression that does not compile is compared as plain text, which is what a run does ([AM2106](../../reference/technical/error-codes.md#am2106)).

### Findings

| Code | Severity | About |
| --- | --- | --- |
| [AM2101](../../reference/technical/error-codes.md#am2101) | error | a step with no definition |
| [AM2102](../../reference/technical/error-codes.md#am2102) | error | a step that two definitions on one node match |
| [AM2103](../../reference/technical/error-codes.md#am2103) | error | a step defined only on a node the feature cannot see |
| [AM2104](../../reference/technical/error-codes.md#am2104) | error | the same, where the definition is in a sibling module under the same parent (a group or a module) |
| [AM2106](../../reference/technical/error-codes.md#am2106) | warning | a Cucumber expression that does not compile |
| [AM2107](../../reference/technical/error-codes.md#am2107) | warning | two definitions with the same expression on one node |
| [AM2109](../../reference/technical/error-codes.md#am2109) | info | a definition no selected scenario uses |

Findings about a step carry `uri`, `line`, `step` and `node`; findings about a definition carry `file`, `line` and `node`; AM2102, AM2103 and AM2104 carry `candidates`.

### With and without the live table

`options.live` is `loaded.live`, the table of the process that loaded the project. It is optional. With it the plan compiles each expression against the parameter types its own runner registered, so `{drinkSize}` matches exactly what a run matches, and a misspelt `{drnkSize}` is reported (AM2106). Without it the standard Cucumber types are known and any other type is replaced by one that matches any text. A definition that uses one is matched approximately: the plan can say "bound" where a run says "undefined", never the other way, and `limits` says which. Use `live` whenever you have it; a model read from a manifest has none.

### A model with no definitions

A model from `loadProject({ definitions: false })` has no step definitions, and no step text either (a static load does not carry it). `planProject` returns every selected scenario with its steps `unchecked` (or none, when the model has no step text), no diagnostics, and a `limits` entry that says so. It cannot say which steps are undefined or unused; load with `definitions: true` for that.

### What the plan does not check yet

With `options.live`, the plan also checks each bound step's table and doc string against what its definition declares ([AM2301](../../reference/technical/error-codes.md#am2301) to AM2304, AM2309 and AM2312); without it, it does not. `requires` gating and the env checks are not in the plan. Parameter types are not modelled, so the plan cannot list them or report one that nothing uses. A definition cannot opt out of AM2109.

## The scope rules, one at a time

The functions `resolveProject` is built from are exported too. They take a **scope index**, made once from the config. Pass the absolute project `root` (`resolveProject` does it for you): relative paths are measured from it, so a group root such as `..` or `../shared` that leaves the project still matches the files inside it.

```ts
import {
  createScopeIndex,
  nodeForFile,
  nodeForFeature,
  nodeIdOf,
  isVisible,
  visibleSteps,
  parseScopeTag,
  selectNodes,
} from "@autometa/project/pure";

const index = createScopeIndex({
  root: "/repo",   // the absolute project root: needed whenever a group root can leave the project
  // platform: "win32",  // optional; defaults to the platform the code runs on
  roots: { features: ["features", "src/groups"] },
  modules: {
    stepScoping: "scoped",
    groups: {
      "back-office": { root: "src/groups/back-office", modules: ["refunds"] },
      shop: { root: "src/groups/shop", modules: ["cart"] },
    },
  },
});
```

### `nodeForFile(index, file)`

File to node: the deepest declared module under the file's group, else the group, else the root.

```ts
nodeForFile(index, "src/groups/back-office/refunds/steps/auth.steps.ts");
// { kind: "module", group: "back-office", modulePath: ["refunds"] }

nodeForFile(index, "src/groups/shop/shop.steps.ts");   // { kind: "group", group: "shop" }
nodeForFile(index, "src/steps/common.steps.ts");       // { kind: "root" }
nodeIdOf(nodeForFile(index, "src/groups/shop/cart/cart.steps.ts"));   // "shop/cart"
```

### `nodeForFeature(index, { uri, tags })`

Feature to node, with the rule that decided and any AM2108 errors.

```ts
nodeForFeature(index, { uri: "src/groups/shop/cart/checkout.feature" });
// { node: { kind: "module", group: "shop", modulePath: ["cart"] }, origin: "path", diagnostics: [] }

nodeForFeature(index, { uri: "features/audit.feature", tags: ["@scope(back-office)"] });
// { node: { kind: "group", group: "back-office" }, origin: "scope-tag", diagnostics: [] }

nodeForFeature(index, { uri: "features/smoke.feature" });
// { node: { kind: "root" }, origin: "root", diagnostics: [] }
```

`parseScopeTag(tags)` reads the first `@scope` tag in any spelling:

```ts
parseScopeTag(["@smoke", "@scope(back-office:refunds)"]);   // { group: "back-office", modulePath: ["refunds"] }
parseScopeTag(["@scope=shop"]);                                    // { group: "shop" }
parseScopeTag(["@smoke"]);                                         // undefined
```

### `isVisible(stepNode, featureNode)` and `visibleSteps(index, steps, featureNode, fileOf)`

```ts
const root = { kind: "root" } as const;
const cart = { kind: "module", group: "shop", modulePath: ["cart"] } as const;

isVisible(root, cart);                                  // true: a module sees the root's steps
isVisible({ kind: "group", group: "back-office" }, cart); // false: another group's steps are out of scope

const steps = [
  { name: "common", file: "src/steps/common.steps.ts" },
  { name: "shop", file: "src/groups/shop/shop.steps.ts" },
  { name: "cart", file: "src/groups/shop/cart/cart.steps.ts" },
  { name: "admin", file: "src/groups/back-office/auth.steps.ts" },
];

visibleSteps(index, steps, cart, (step) => step.file).map((step) => step.name);
// ["cart", "shop", "common"]: most specific first; "admin" is not visible
```

`visibleSteps` works on any objects; `fileOf` tells it where each was registered. Pass steps in registration order: equal-rank steps keep it. When `stepScoping` is not `"scoped"`, or no group is declared, every step is returned in the order given.

### `selectNodes(index, { groups, modules })`

```ts
const selection = selectNodes(index, { groups: ["shop"] });
Array.from(selection.selected);   // ["shop", "shop/cart"]
selection.active;                  // true when -g or -m named anything
selection.diagnostics;             // AM1201, AM1202, AM1203
```

## Ids

Ids are derived from what the thing is, never from a counter, so two processes that load the same project agree.

```ts
import { deriveStepId, deriveScenarioId } from "@autometa/project/pure";

deriveStepId("shop/cart", "Given", { kind: "cucumber", source: "a shopper adds {int} items" });
// a 12-character hash of node, keyword, expression kind and expression source

deriveStepId("shop/cart", "Given", { kind: "cucumber", source: "a shopper adds {int} items" }, 2);
// the same hash with "-2": the second registration of that text on that node

deriveScenarioId("src/groups/shop/cart/checkout.feature", "parser-id-7");
```

The same text on another node is a different step, with a different id.

A RegExp's flags are part of its expression, so they are part of its id. `/^the menu$/` and `/^the menu$/i` match different text, and they are two steps with two ids:

```ts
const menu = { kind: "regexp" as const, source: "^the menu$" };

deriveStepId("shop/cart", "Given", { ...menu, flags: "" });   // unchanged: the id a flagless RegExp always had
deriveStepId("shop/cart", "Given", { ...menu, flags: "i" });   // a different id, from the same source
```

A flagless RegExp and a Cucumber expression keep the id they had before flags were part of the id. A RegExp with flags gets a new id, so a project that uses one changes that id once, on the first load after upgrading. A flagged RegExp is not a repeat of the flagless one: its id has no `-2`, whichever is registered first. The duplicate check ([AM2107](../../reference/technical/error-codes.md#am2107)) already compares flags, so the two are not reported as the same definition.

## Using it from a script

Everything above takes data, so any loader can feed it. A sketch that lists where each feature of a project runs, reading files with your own code:

```ts
import { readFileSync } from "node:fs";
import { createScopeIndex, nodeForFeature, nodeIdOf } from "@autometa/project/pure";

const index = createScopeIndex({ roots: { features: ["features"] }, modules: config.modules });

for (const uri of featureFiles) {                       // paths relative to the project root
  const tags = (readFileSync(uri, "utf8").match(/@[\w:=()/-]+/gu) ?? []);
  const placed = nodeForFeature(index, { uri, tags });
  console.log(uri, "->", nodeIdOf(placed.node), `(${placed.origin})`);
}
```

## Loading a project: `loadProject`

`loadProject` does what the CLI does before it runs anything: finds the config, runs it under the profile, expands the roots, parses the features and, when you ask, imports the step files and reads what they registered. `resolveLoadedProject(loaded)` turns the result into a `ProjectModel`; `loaded` also holds the parsed features and the live step objects behind it.

```ts
import { loadProject, resolveLoadedProject } from "@autometa/project";

// Static: config and file lists only. No step file is imported, no feature is parsed.
const staticLoad = await loadProject({ cwd: process.cwd(), features: false });
console.log(resolveLoadedProject(staticLoad).nodes.map((node) => node.id));

// Full: imports events, support and step files, parses features, lists every step and hook.
const full = await loadProject({ cwd: process.cwd(), definitions: true });
const model = resolveLoadedProject(full);
console.log(model.steps.length, "steps;", model.hooks?.length ?? 0, "hooks");
```

| Option | Default | Meaning |
| --- | --- | --- |
| `cwd` | `process.cwd()` | where the config search starts |
| `config` | | an explicit config file, as `-c` gives it |
| `profile` | | the profile, as `-e` gives it. Else `AUTOMETA_ENVIRONMENT`, else the config's selector |
| `tags` | | a tag expression that overrides `test.tagFilter` in the resolved config, as `--tags` does. Else `AUTOMETA_TAGS`, then `CUCUMBER_FILTER_TAGS`, both read from `env`. `autometa run` passes its `--tags` here so the manifest it writes carries the filter the run uses |
| `noExclude` | | `true` leaves `test.exclude` out of the resolved config, as `autometa run --no-exclude` does. Else `AUTOMETA_NO_EXCLUDE` (`1` or `true`) in `env`. Without either, the config's exclusion stays in `resolved.test.exclude`, apart from `resolved.test.tagFilter`: a tool that matches scenarios itself joins them with `composeTagExpression(selection, exclude)` from `@autometa/config`, as `autometa run` does before it passes `tags` in the selection to `resolveLoadedProject` |
| `definitions` | `false` | import the step files and list their steps and hooks |
| `features` | `true` | parse the feature files |
| `fingerprints` | `true` | hash the config, features and step files into `rev` |
| `strict` | `false` | unknown config keys become errors ([AM1004](../../reference/technical/error-codes.md#am1004)) |
| `importFile` | `jiti` | how a step file is imported. Pass your own to use a runner's loader |
| `mode` | | `"introspect"` imports the files with the [loading contract](#introspection-mode) enforced, and collects what goes wrong as diagnostics instead of stopping at the first file that throws |
| `detectors` | `"error"` | with `mode: "introspect"`: whether the detectors' findings ([AM1101](../../reference/technical/error-codes.md#am1101) to [AM1105](../../reference/technical/error-codes.md#am1105)) are errors or warnings. `autometa run`'s preflight passes `"warn"` until 1.0 |
| `writable` | | with `mode: "introspect"`: folders a file may write to while it loads, besides the temp folder and any `node_modules/.cache` |

### A project written as a suite tree

With `definitions: true`, a load imports the step files and reads what they registered. In a suite-tree project, importing the files creates tree nodes (`defineSuite`, `root.group`, `group.module` from `@autometa/autometa`). The collector reads what the nodes registered. A step's node is the node it was **registered on**, whichever file it is in, and its id is the id the model derives for that node, keyword and expression.

A project that makes no tree node has no steps. A feature of it stops with [AM2506](../../reference/technical/error-codes.md#am2506) under a native runner, and the standalone runtime reports each of its steps as undefined. (The rc builder, and the error for a project that mixed it with a tree, [AM2503](../../reference/technical/error-codes.md#am2503), are gone.)

The config declares the nodes under `modules.groups`. Features are placed by their folder from the config alone (a static load imports no step file), so the tree is checked against the config and does not replace it. A group or module the tree declares and the config does not is [AM2504](../../reference/technical/error-codes.md#am2504), and its steps are left out of the model.

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: {
      features: ["features", "src/groups"],
      steps: ["src/suite.ts", "src/groups/**/*.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: { cafe: { root: "src/groups/cafe", modules: ["orders"] } },
    },
  },
});
```

```ts title="src/groups/cafe/node.ts"
import { root } from "../../suite";

export const cafe = root.group("cafe", {});
export const orders = cafe.module("orders", {});
export const { Given } = orders;

Given("a latte is ordered", () => {});
```

```ts
const loaded = await loadProject({ cwd: process.cwd(), definitions: true });
const model = resolveLoadedProject(loaded);
console.log(Object.values(model.steps).map((step) => `${step.node}: ${step.expression.source}`));
// ["cafe/orders: a latte is ordered"]
```

`loaded.live` is a `LiveDefinitions` whose `tree` member holds the registrations. The plan reads each node's own parameter types from it: an expression on a node can use `{money}` when the node or an ancestor defines it, and not when only a sibling does. `loadProject` clears the registry before it imports the files, and forgets the project's own modules from Node's require cache when it uses its default loader, so loading again in one process reads the files again. A custom `importFile` has to do the same for its own cache.

A tree project runs on every host through `featureEntry`: it collects the tree's definitions, binds the feature against the steps its node sees, and asks the tree's executor (installed by importing `@autometa/suite-tree`) for the environment to run them in, so the standalone runtime, Vitest, Jest, Playwright and the Messages stream need nothing of their own. A tree with no executor in the process stops the feature with [AM2506](../../reference/technical/error-codes.md#am2506). See [Write a project as a suite tree](../../guide/suite-tree.md) and the [suite tree reference](../../reference/api/suite-tree-api.md).

The collector is exported from `@autometa/project/tree` (`collectTreeDefinitions`, `isTreeProject`, `readTreeRegistry`) for a host that reads the registry itself.

### Introspection mode

Loading a project runs user code: every event, support and step file is imported so what it registers can be read. The contract is that **importing registers things and does nothing else**. An import must not read env, open a connection or start a server, spawn a process, write a file outside the cache and temp folders, or leave a timer, listener or socket running. Calling `define*` functions, building plain values and importing other modules are all fine.

`loadProject({ definitions: true, mode: "introspect" })` watches for these while it imports, one file at a time. A violation does not stop the load: it becomes a diagnostic on the model with the file (and the line, when the call is synchronous), the file is listed in `loaded.incomplete`, and the load goes on with the next file, so one pass names every problem.

```ts
import { loadProject, resolveLoadedProject } from "@autometa/project";

const loaded = await loadProject({ definitions: true, mode: "introspect", detectors: "warn" });
for (const diagnostic of resolveLoadedProject(loaded).diagnostics) {
  console.log(diagnostic.code, diagnostic.severity, diagnostic.file, diagnostic.line);
}
console.log("could not read the steps of", loaded.incomplete);
```

| Code | Found | How |
| --- | --- | --- |
| [AM1101](../../reference/technical/error-codes.md#am1101) | a connection, or a server listening | `net.Socket.prototype.connect` and `net.Server.prototype.listen` are replaced for the load; `fetch`, `http` and database drivers go through them. The call throws instead of acting. |
| [AM1102](../../reference/technical/error-codes.md#am1102) | an env read | `process.env` is a proxy for the load. A read whose innermost stack frame is a project file is recorded; a dependency's own read is not. Under `detectors: "warn"` the read goes through. |
| [AM1103](../../reference/technical/error-codes.md#am1103) | a process started | `spawn`, `exec`, `execFile`, `fork` and their synchronous forms are replaced. |
| [AM1104](../../reference/technical/error-codes.md#am1104) | a file written | the `fs` and `fs.promises` write functions are replaced; the temp folder, `node_modules/.cache` and `writable` are allowed. |
| [AM1105](../../reference/technical/error-codes.md#am1105) | something left running | an async hook records each timer and handle a project file creates during its import; one still keeping the process alive when the import settles is reported for that file, then cleared or closed once every file has loaded (a later file may be awaiting it). |
| [AM1108](../../reference/technical/error-codes.md#am1108) | an Autometa API that needs a running scenario was called | `guardIntrospection(operation, hint)`, below. Always an error. |
| [AM1109](../../reference/technical/error-codes.md#am1109) | a file threw something that is not a diagnostic | the error, with the file's own frames. Always an error. A diagnostic the file threw (an error with its own `AM` code) is not AM1109: it is a finding under its own code, with `loading: true` (see below). A failure after a blocked call is reported as well as the blocked call, unless the file's error is the detector's (or has it as its `cause`). |
| [AM1110](../../reference/technical/error-codes.md#am1110) | the loader could not import a file the runner may | a module name only a Vite alias, tsconfig `paths` or Jest `moduleNameMapper` maps, a package that refuses to be required (`vitest`), or a runner global (`jest`, `vi`). Always a warning; the file is in `loaded.incomplete`. |

**A diagnostic a file throws while it loads** (an error with its own `AM` code: [AM2502](../../reference/technical/error-codes.md#am2502) from the suite tree, [AM4501](../../reference/technical/error-codes.md#am4501) from a `defineHttpSteps(...)` mapping with a mistyped key, [AM2533](../../reference/technical/error-codes.md#am2533) for a second root) is not an AM1109. The finding keeps the diagnostic's own code, its text as the `message`, the file and the line of the first stack frame in that file, `severity: "error"` and `loading: true`, with no stack and no `detail`. A diagnostic found down the `cause` of another error counts too. `exitCodeOfDiagnostics` answers `3` for a finding with `loading: true`, whatever its code, so the exit code of the CLI commands does not change; `ProjectDiagnostic.code` is `ProjectDiagnosticCode | AutometaCode`, where `AutometaCode` is any `` `AM${number}` ``.

```ts
const model = resolveLoadedProject(await loadProject({ definitions: true, mode: "introspect", detectors: "warn" }));
for (const diagnostic of model.diagnostics) {
  console.log(diagnostic.code, diagnostic.loading === true, diagnostic.file, diagnostic.line);
}
// a mapping with a mistyped key:   AM4501 true steps/orders.steps.ts 3
// a file that throws a TypeError:  AM1109 false steps/broken.steps.ts undefined
```

The built-ins are restored before `loadProject` returns, whatever happened. The detectors are also switched off at that point, so a function a dependency captured while they were on (`const { execFileSync } = require("node:child_process")`) works as the original afterwards. A wrapper asks for the load in progress each time it is called, so the same captured function is checked again when a later load in the process reaches the dependency through the module cache (a load evicts the project's own modules, not `node_modules`). The `@autometa/events` bus is swapped for an empty one during the load, so a listener registered at the top level of an events file is dropped with it, and the listeners that were already registered stay. One introspection load runs at a time per process (the patches are global). A load evicts the project's own modules from Node's require cache first, so a second load runs the files again.

**This is detection, not a sandbox.** It catches the mistakes people make. It does not stop deliberate evasion, and it does not see a function captured before the patch, a native addon, or a worker thread.

An API that must not run while a project is only being loaded calls the guard first:

```ts
import { guardIntrospection } from "@autometa/project/runtime";

export function buildHttpFixture(baseUrl: string) {
  guardIntrospection("Building the http fixture");   // throws AM1108 during an introspection load, else nothing
  // ...
}
```

The HTTP client of `@autometa/http` is the first caller: sending a request during an introspection load throws AM1108, so a step file that calls a service at its top level fails with the file named instead of reaching the service. `autometa steps` and the `run` preflight both load in this mode.

An async call that a file starts and does not await (`void http.poll(...)`) rejects after the import has returned. The loader holds `unhandledRejection` for each import and for the tick after it, attributes what it collects to that file (a guard refusal is the file's AM1108, a rejection whose reason is a diagnostic is reported under that diagnostic's code, any other rejection is its AM1109), and gives the previous listeners back, so no entry point has to be special-cased.

The guard reads one flag, kept as [shared state](./shared-state.md) under the name `@autometa/project/introspection`, so every copy of the package in a process agrees, and a package that cannot depend on `@autometa/project` can read the same flag. `@autometa/http` does:

```ts
import { sharedState } from "@autometa/errors";

// Version 1 of the flag; "@autometa/http" is the package that is asking.
const flag = sharedState<unknown>("@autometa/project/introspection", 1, "@autometa/http");

const loadingAProject = flag.read() !== undefined;
```

If the copy of `@autometa/project` in the process keeps another version of the flag than the reader expects, the read throws [AM1021](../../reference/technical/error-codes.md#am1021) (exit code `3`), at the call that found out. (Before this change the flag was a property of `globalThis` under `Symbol.for("autometa.introspection")`, and `@autometa/project` exported its key as `INTROSPECTION_STATE_KEY`. Both are gone: use `isIntrospecting()` from a package that depends on `@autometa/project`, and `sharedState` from one that does not.)

## The manifest: `writeManifest` and `getProject`

The manifest is the model, written as JSON, named by its `rev` and a hash of its text (`<rev>-<content hash>.json`), so two manifests that differ in anything a worker reads, such as the recorded bindings, are two files even when their `rev` is the same. `autometa run` writes one and gives its path to the runner through `AUTOMETA_MANIFEST`, so every worker reads the same answer instead of working it out again.

```ts
import { loadProject, resolveLoadedProject, writeManifest } from "@autometa/project";

const loaded = await loadProject({ cwd: process.cwd(), definitions: true });
const path = writeManifest(resolveLoadedProject(loaded));
console.log(path);
// node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json   (honours AUTOMETA_CACHE_DIR)
```

`writeManifest` also **prunes**: after it writes, the project's folder keeps only its newest `keep` manifests (default `MANIFESTS_KEPT`, ten, by modification time), the one just written always among them, and deletes the rest. Other projects' folders, and files that are not named `<rev>-<hash>.json` (or the older `<rev>.json`), are left alone; a manifest that cannot be deleted stays, and never fails the write.

```ts
import { MANIFESTS_KEPT, writeManifest } from "@autometa/project";

writeManifest(model);                // keeps the newest MANIFESTS_KEPT (10)
writeManifest(model, { keep: 3 });   // keeps the newest three; a keep below 1 is read as 1
```

The middle folder is `projectCacheKey(root)`, a hash of the project root. The `rev` leaves the root out, so two checkouts with identical files have one `rev`; the folder keeps them from sharing a manifest (which records the absolute root) when they share a cache folder.

`autometa run` writes a **definitions** manifest when its preflight ran, and a **static** one when it did not (`--no-preflight`, `--dry-run`). The definitions manifest is the model the preflight resolved from `loadProject` with `definitions: true` and `mode: "introspect"`: the step files are imported once, by the preflight, and never again to write it. The static one calls `loadProject` with `definitions: false` and `features: false`. Both take `profile` and `tags` from the run's flags, and a selection built from `-g`, `-m`, the tag expression and the paths on the command line. It never overwrites an `AUTOMETA_MANIFEST` you set. See [The project manifest](../../reference/technical/cli.md#the-project-manifest) and [Running without the CLI](./running-without-the-cli.md#the-manifest).

```ts
import { loadProject, resolveLoadedProject, writeManifest } from "@autometa/project";

// What `autometa run -e staging --tags "@smoke" -g billing` records.
const loaded = await loadProject({ profile: "staging", tags: "@smoke", definitions: false, features: false });
const path = writeManifest(resolveLoadedProject(loaded, { groups: ["billing"], tags: "@smoke" }));
```

A definitions manifest also carries the plan's [recorded bindings](#recorded-bindings): `autometa run` writes `{ ...model, bindings: plan.bindings }`. `bindings` is not part of the `rev`, which depends on the features and steps the bindings are a function of.

```ts
import { loadProject, planProject, resolveLoadedProject, writeManifest } from "@autometa/project";

// What `autometa run` writes after its preflight.
const loaded = await loadProject({ definitions: true, mode: "introspect" });
const model = resolveLoadedProject(loaded);
const { bindings } = planProject(model, { live: loaded.live });
const path = writeManifest(bindings ? { ...model, bindings } : model);
```

`getProject()` is what a worker calls. One rule:

1. `options.manifest` or `AUTOMETA_MANIFEST` names a manifest: read it. A missing file, bad JSON or another schema is [AM1011](../../reference/technical/error-codes.md#am1011).
2. Otherwise, a `model` you pass is used as it is (the CLI's standalone runtime is handed the preflight's, bindings included, and reads no file).
3. Otherwise resolve the project in this process, with the same code, from the config alone, and remember the result until the config file or the [quarantine file](../../reference/technical/quarantine.md) changes.

```ts
import { getProject } from "@autometa/project/runtime";

const project = await getProject();
console.log(project.source);        // "manifest" or "in-process"
console.log(project.root);          // the config's folder
console.log(project.model.scoping); // "scoped"
```

What a quarantine entry matches depends on the feature files (scenario names, `@id:` tags, lines and example rows), so for a project whose quarantine file has entries the remembered result is also dropped when one of those feature files is edited. Rename a quarantined scenario, or insert lines above it, and the next `getProject` returns a model whose entry is `unmatched` ([AM7003](../../reference/technical/error-codes.md#am7003)) or points at the new line, with no change to the config or the quarantine file. The check is one `stat` of each feature file per call and runs only when the file has entries. A project without entries, and a manifest, are not affected. An entry holds through its `expires` day in UTC, so a process that stays up past midnight UTC resolves the quarantine file again on its next call, and an entry that expired the day before is `expired`.

A host that watches files calls `clearProjectCache()` when one is added or removed, so the next `getProject` lists the roots again; a manifest is not affected. A `getProject` call that was still listing the roots when `clearProjectCache()` ran returns its result to the callers that asked before it, and does not keep it: the next call lists the roots again.

A host that has already run the config (the CLI's standalone runtime has) passes it in, so the config file is neither searched for nor run a second time; `groups` and `modules` narrow the roots the way `-g` and `-m` do for a config with `modules.relativeRoots`:

```ts
import { getProject } from "@autometa/project/runtime";

const project = await getProject({
  cwd: process.cwd(),
  loaded: { config, path: "/repo/autometa.config.ts" }, // a Config instance you already hold
  profile: "staging",
  groups: ["backoffice"],
});
console.log(project.source); // "in-process"; a manifest named by AUTOMETA_MANIFEST would still win
```

The config instance is part of what the project is cached under: a host that passes a new instance for the same file (a watching host that rebuilds its config) gets a project resolved from the new one, and the same instance gets the cached one.

A runner started directly (`pnpm exec vitest run`) and one started by `autometa run` therefore agree on a feature's node and the files it loads. See [Running without the CLI](./running-without-the-cli.md).

## Registering a feature: `featureEntry`

`featureEntry(uri, load, options)` is the whole step between a feature file and a host. It reads the project, places the feature on its node, imports the step files that node can see with the `load` function you give it, collects what they registered, checks it against the manifest, builds the environment its node's steps and hooks run in and builds the plan.

```ts
import { featureEntry } from "@autometa/project/runtime";

const entry = await featureEntry(
  "src/features/back-office/get-admin.feature",
  (file) => import(file) // the host's own loader, so its transforms, caches and watch mode apply
);

console.log(entry.node);            // "back-office"
console.log(entry.nodeOrigin);      // "path"
console.log(entry.files);           // absolute step files imported, in load order
console.log(entry.visibleStepIds);  // the steps this feature can use, most specific first
// entry.environment and entry.plan are what the host hands its executor.
console.log(entry.quarantine);      // the quarantine file's entries that hold in this feature (empty without the file)
```

`entry.quarantine` lists, for each entry of the [quarantine file](../../reference/technical/quarantine.md) that holds in the feature, `{ index, line, rows?, entry }`: the entry's index in the file, the scenario's line, the outline rows the entry covers and the entry itself. An entry that is expired, names nothing or is ambiguous is not in it. The project resolves the file once, with the whole project's scenarios, so a host started directly and one started by `autometa run` (which reads the manifest) get the same answer.

When the manifest records bindings, `entry.plan`'s feature scope carries the feature's lines (`scope.bindings`, with the manifest's path as its `source`), and the test builder runs them. A feature the manifest does not list (added after it was written, or one the roots never listed) has no bindings, and a worker matches its steps itself; one it does list but whose step lines it has no binding for is [AM1010](../../reference/technical/error-codes.md#am1010).

Under `stepScoping: "scoped"` a feature imports only the root's step files and its own group's (and, for a module, the files on its path). Under `"global"` it imports all of them. Every runner loads the events, the support roots and the steps, in that order; pass `roots: ["events", "steps"]` to skip the support roots in a tool that does not need them. A step file that a support, events or `app` root matches as well as the steps root (`roots.app: ["src"]` with `roots.steps: ["src/steps"]`) is listed under both, and imported once: the steps list keeps every file the steps root matches, so a tool that loads only events and steps still imports it.

`featureEntrySync` is `featureEntry` for a host that cannot wait. Its `load` must return the module's exports (pass `require`). A loader that returns a promise throws [AM1015](../../reference/technical/error-codes.md#am1015), naming the file.

Three options serve a host that does part of the work itself, as the CLI's standalone runtime does:

- `project` is a project you already read with `getProject`, so each feature does not look it up again (a manifest is read from disk on every lookup).
- `executor` is what builds a feature's environment when the imported files made no suite tree and the process has no suite-tree executor either (no file imported `@autometa/autometa`). A project with features and no step files can then still report undefined steps. Without it that feature stops with [AM2506](../../reference/technical/error-codes.md#am2506), a `ProjectError` with `code` and the feature's `uri`: a host can fail that feature alone and run the rest, as all four runners do. The CLI's standalone runtime passes the suite tree's own (`createTreeEnvironment`).
- `host` is `{ name, wholeRun, worker?, run? }`: the host the feature runs on, and whether one of its processes is the whole run (D-109). A run is everything one command runs, so a host whose test files run apart from one another (Vitest, Jest and Playwright pass `wholeRun: false` with their names, and `worker` says what a worker is there: "one test file", or on Playwright "one worker process") refuses a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches: it fails with [AM2534](../../reference/technical/error-codes.md#am2534) when it loads, before any scenario. The standalone runtime passes `{ name: "the standalone runtime", wholeRun: true }`. `run` is for a process that is not the whole run and can reach the one that is, as a worker of the standalone runtime can: nothing is refused then. Leaving `host` out means the caller's process is the whole run, which is true of a program that calls `featureEntry` for every feature itself. The type is exported as `FeatureHost`.

```ts
import { featureEntry, getProject } from "@autometa/project/runtime";

const project = await getProject();
for (const feature of featureFiles) {
  const entry = await featureEntry(feature, (file) => import(file), { project });
}
```

### Synchronous hosts: `featureEntrySync`

Jest collects a feature's tests while a module is being required, and Playwright does the same when it loads CommonJS, so neither can wait for a promise. `featureEntrySync(uri, load, options)` takes the same arguments and runs the same steps in the same order as `featureEntry`; it differs in two ways. The project comes from `getProjectSync` (a manifest is read synchronously either way, and the in-process path lists the roots with the synchronous glob), and `load` must return each module's exports itself, which is what `require` does. A `load` that returns a promise throws instead of collecting nothing.

```ts
import { featureEntrySync, getProjectSync } from "@autometa/project/runtime";

const project = getProjectSync();     // same cache as getProject
const entry = featureEntrySync(
  "src/features/back-office/get-admin.feature",
  (file) => require(file),            // the module's own require: Jest's transforms and registry apply
  { roots: ["events", "support", "steps"] }   // the default
);
console.log(entry.node, entry.visibleStepIds);
```

`loadProjectSync(options)` in `@autometa/project` is the same for a static load: the config and the file lists, no step files imported (so it takes no `definitions` or `importFile`). `getProject` and `getProjectSync` share one cache, so a worker resolves the project once whichever it calls.

## Checking a manifest: `bind`

`bind(model, liveSteps, options)` compares the steps a worker registered with the manifest. When the manifest lists steps (it was written with `definitions: true`), and a file the worker imported registers different ones, `bind` throws [AM1010](../../reference/technical/error-codes.md#am1010) naming those files. A manifest written without definitions lists no steps, so `bind` has nothing to compare and accepts everything: workers then compute visibility from the live definitions with `visibleSteps`.

A definitions manifest also records the step roots' globs (`model.files.stepGlobs`). Pass `root` and `bind` expands them again, once per model per process, and throws AM1010 for a step file that matches now and is not in `model.files.steps` (added), or is listed and no longer matches (deleted). `featureEntry` passes it. The check covers the whole project, not only the files in `loadedFiles`.

```ts
import { readManifest } from "@autometa/project";
import { bind } from "@autometa/project/runtime";

const model = readManifest(process.env.AUTOMETA_MANIFEST as string);
// Throws AM1010 naming src/steps/refunds.steps.ts if that file was added after the manifest was written.
bind(model, liveSteps, { root: model.root, manifestPath: process.env.AUTOMETA_MANIFEST });
```

### Ids are the model's

`featureEntry` hands the host a plan whose steps and hooks carry the model's ids (`entry.visibleSteps[n].id`, `entry.plan.hooksById`) rather than the runner's `step-<n>` and `hook-<n>`, which depend on what the process registered first. `deriveStepIds` and `deriveHookIds` (from `@autometa/project/pure`) are the functions that make them.

```ts
import { createScopeIndex, deriveHookIds } from "@autometa/project/pure";

const index = createScopeIndex({ root: "/repo", roots: { features: ["features"] } });
const [first, second] = deriveHookIds(index, [
  { kind: "Before", description: "reset the audit log", source: { file: "steps/root.steps.ts" } },
  { kind: "Before", description: "reset the audit log", source: { file: "steps/root.steps.ts" } },
]);
console.log(first?.id, second?.id); // "7fd91f81636e", "7fd91f81636e-2": the same on every machine
```

## Conformance kit

`@autometa/project/testing` holds in-memory fixture projects and the checks that every host (CLI standalone, Vitest, Jest, Playwright) must pass on them. Each host runs the same projects, with and without a manifest, and reports what it registered; `checkRun` compares that with the expected model and `renderParityTable` prints the result.

```ts
import { conformanceProjects, materializeProject, judgeRun, renderParityTable } from "@autometa/project/testing";

const cells = [];
for (const project of conformanceProjects) {
  // Write the project below a node_modules that holds the @autometa packages, then drive your host over it.
  const dir = materializeProject(project, `.conformance/${project.name}`);
  const run = await myHost(dir, project.env); // returns { scenarios: [{ file, title, status }], trace: ["label", ...] }
  cells.push(judgeRun(project, "vitest", "manifest", run));
}
console.log(renderParityTable(cells));
```

`checkPlan(project, model, plan)` is the model-level counterpart for the plan: each project states, in `expect.model.plan`, which steps must come out undefined, ambiguous or out of scope, which definitions must be unused and which codes the plan must report. The `scope/scoped-groups` project, for instance, expects the two out-of-scope steps its failing scenarios use, and `scope/equal-rank-tie` expects the two ties and their twins.

Each expected scenario has a `status` of `passed`, `failed` or `skipped`. A scenario is `skipped` when a step calls `skip(reason)` and ends it pending, or when its node's `requires` is not met, so the profile skips it before any step runs. `behaviour/skip-and-requires` covers both, with the steps after the `skip` expected not to trace, beside an ordinary scenario that passes:

```ts
const skipped = conformanceProjects.find((project) => project.name === "behaviour/skip-and-requires");
// expect.scenarios includes { file: "features/skip.feature", title: "a scenario that is not finished", status: "skipped" }
```

A project whose outcome can differ by operating system carries a `platformDelta` reason: path-derived scoping, config and support-root discovery, environment hand-over, and one behaviour smoke check of the host bridge. `selectConformanceProjects()` returns every project, or only the marked ones when `AUTOMETA_CONFORMANCE=platform` (`full` or unset means all; any other value throws). A host differential iterates the selection, so a slow CI runner can prove the platform delta while a fast one runs the whole kit:

```ts
import { selectConformanceProjects } from "@autometa/project/testing";

// AUTOMETA_CONFORMANCE=platform pnpm --filter @autometa/vitest-plugins exec vitest run src/__tests__/differential.spec.ts
for (const project of selectConformanceProjects()) {
  // six projects with the variable set, sixteen without; each carries project.platformDelta as its reason
}
```

CI sets the variable on its Windows leg only. The Vitest, Jest and Playwright differentials read it; the standalone differential in `@autometa/cli` always runs every project.

A host is known to disagree with a project when the project's `known` lists it with a reason; the cell then reads `known` and does not fail CI. A known case that starts passing fails, so the entry is removed in the change that fixes it.
