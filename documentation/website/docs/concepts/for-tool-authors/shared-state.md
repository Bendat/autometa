---
title: "State shared between copies of a package"
sidebar_label: "Shared state between package copies"
description: "How copies of a package in one process share state, and what happens when they disagree."
slug: /concepts/for-tool-authors/shared-state
---

# State shared between copies of a package

Some state has to be one per process, however many copies of a package the process holds. A Vitest test file can load `@autometa/suite-tree` twice: once as an ES module, once as CommonJS through a config file. `@autometa/project` reads the suite tree's registry without importing the suite tree, and `@autometa/http` reads the executor's attach function without importing the executor. Each of these is a value kept where every copy, and every reader, can find it: one table on `globalThis`, reached through one function, `sharedState` from `@autometa/errors`.

This page is for people who work on Autometa's packages, and for anyone who writes a package that has to read a state of Autometa's. A suite or a host never uses it.

## The one key

All the state is in one table: `globalThis[Symbol.for("@autometa/seams")]`, a `Map` from a state's name to `{ version, owner, value }`. That table's shape is the only thing frozen across releases, for good. Nothing else touches `globalThis` for state: a spec (`scripts/seams.spec.ts`) fails when a package reads `globalThis` for anything but the platform's own properties (`fetch`, `process`, `performance`, `crypto`, `structuredClone`), or uses a `"__AUTOMETA_..."` string as a key.

```ts
import { sharedState } from "@autometa/errors";

// The name is "@autometa/<package>/<kebab-name>": the package that owns the state, and what it is.
// The version is a whole number the owner raises when the shape of the value changes.
// The third argument is the package that is calling.
const registry = sharedState<SuiteTreeRegistry>("@autometa/suite-tree/registry", 1, "@autometa/suite-tree");

registry.getOrCreate(() => ({ nodes: new Map(), registrations: [] })); // the value, made if no copy has
registry.read();   // the value, or undefined when no copy has made it
registry.set(value);
registry.clear();
```

A handle holds nothing: each call looks the table up, so a handle made when the module loads stays right when the state is cleared or replaced.

## A state that outlives a sandbox

A state is held on `globalThis`, and some hosts give every test file a `globalThis` of its own: Jest runs each test file of a worker in a fresh sandbox, so a state on `globalThis` is new to the second file a worker runs. That is right for most state (a registry belongs to one file's load), and wrong for a count that must go on for the life of the process. `sharedState` takes a fourth argument for that:

```ts
// Held on the process-wide anchor instead of globalThis: the second test file of a Jest worker finds what the first left.
const values = sharedState<ProcessValues>("@autometa/suite-tree/unique-values", 1, "@autometa/suite-tree", { lifetime: "process" });
```

`lifetime: "process"` keeps the table of such states under one registered symbol, `Symbol.for("@autometa/errors/process-seams")`, on Node's `os` module (reached with `process.getBuiltinModule`, so the package imports no `node:` module and stays safe in a browser; where there is no such function the anchor is `globalThis`). A core module is the one thing every sandbox of a process shares, and a new process starts with none of it. In every other respect the state is the same: one name, a version beside the value, the same `read`, `getOrCreate`, `set` and `clear`, and AM1021 when a copy expects another version. A name has one lifetime: the two kinds are two tables, so a state is always asked for with the same options, and `scripts/seams.spec.ts` checks that every call says what the table says. Use it only for state that has to survive a sandbox; the default is the right one for everything else.

## A mismatch is loud

The version is not part of the key. That is on purpose. With `@autometa/suite-tree/registry@1` as the key, a suite tree that moves to version 2 would write one key and a `@autometa/project` still on version 1 would look under another, find nothing and report a project with no nodes. With one key and the version beside the value, either side can see the other: the call that finds a version it does not expect throws [AM1021](../../reference/technical/error-codes.md#am1021) (exit code `3`), whether it reads or writes, and leaves the state as it was.

```text
AM1021: Two Autometa packages in this process disagree about "@autometa/suite-tree/registry": @autometa/suite-tree keeps version 2 of it and @autometa/project expects version 1. Install releases that were published together: run "pnpm why @autometa/suite-tree" (or "npm ls @autometa/suite-tree") to see what brings each, then update or dedupe.
```

`autometa verify` prints it as one line and exits `3`:

```bash
pnpm exec autometa verify
# AM1021 error: Two Autometa packages in this process disagree about "@autometa/suite-tree/registry": ...
# See https://bendat.github.io/autometa/docs/reference/error-codes#am1021
```

## The rule for raising a version

Raise the version of a state when you change its shape in a way an older copy cannot use: a field an older reader needs is removed or means something else, or an older writer would put in a value a newer reader cannot read. Raise it in the owner's `sharedState` call, in every reader's call, and in the table in `scripts/seams.spec.ts`, which fails when a call's name or version is not in the table. A change that only adds an optional field an older copy can ignore does not raise it.

Two releases of one package are ordinary: packages are versioned one by one, and a reader that is one release behind its owner is the case this exists for. A state that never changes shape stays at version `1` for ever.

## The states

| Name | Kept by | Read without importing the owner by |
| --- | --- | --- |
| `@autometa/suite-tree/registry` | suite-tree | project (the collector) |
| `@autometa/suite-tree/epoch` | suite-tree | |
| `@autometa/suite-tree/internal-maps` | suite-tree | |
| `@autometa/suite-tree/class-composition` | suite-tree (what `@injectable` and `@inject` say about a class, and what an instance was given, so a class decorated through one copy is provided by another) | |
| `@autometa/suite-tree/unique-values` | suite-tree (what `unique` has counted in this process, and the process's nonce; `lifetime: "process"`) | |
| `@autometa/executor/host-end` | executor | |
| `@autometa/executor/host-fixtures` | executor (the running test's fixtures, which the Playwright executor sets and the suite tree reads) | |
| `@autometa/executor/step-scope` | executor | assertions |
| `@autometa/executor/attachment-context` | executor | |
| `@autometa/executor/attach-api` | executor | http (the ledger) |
| `@autometa/executor/thrown-relay` | executor | |
| `@autometa/executor/console-capture` | executor (the standalone runtime patches the console once, whichever copy asked) | |
| `@autometa/assertions/all-scope` | assertions | |
| `@autometa/assertions/record-mode` | assertions | |
| `@autometa/cucumber-expressions/warned-flags` | cucumber-expressions (the parameter type flags already warned about, AM2541) | |
| `@autometa/events/bus` | events | project (an introspection load hides it) |
| `@autometa/env/redactor` | env | |
| `@autometa/env/redact-api` | env (`redact`, published at load) | executor (masks the console it captures), playwright-executor (masks the console of a Playwright worker) |
| `@autometa/env/run-identity` | env (the run's id, shared by the copies in one process) | |
| `@autometa/http/value-redactor` | http (`@autometa/env`'s redactor, installed by `@autometa/http/runner` and `/steps`) | |
| `@autometa/http/mask-names` | http | env (`registerMaskNames` writes the config's `reporting.mask` into it, so http reads the names without importing env) |
| `@autometa/http/ledger-scenarios` | http | |
| `@autometa/http/secret-values` | http (a weak set of the objects and bytes a placeholder function made from a secret) | |
| `@autometa/project/introspection` | project | http |
| `@autometa/project/root` | project (recorded before a project's step files are imported) | http (shows a mapping's file from the project root), playwright-executor (places a feature's steps from it) |
| `@autometa/project/rewritten-maps` | project | scopes (maps a bundled file's locations back to its source) |
| `@autometa/playwright-executor/bridge` | playwright-executor (whether a worker's events are subscribed, the running step's log, the scenario's view held for the test) | |
| `@autometa/playwright-executor/console-redaction` | playwright-executor (the console methods it wrapped in a worker, so a second copy wraps them once) | |

All are at version `1`, except `@autometa/suite-tree/registry`, which is at version `2` (a node that `provide` declares carries the fixtures its deps resolved to, which a copy of version 1 does not read: it finds a fixture's deps from the text of its factory, so a provider's async deps would never be prepared), `@autometa/project/root`, which is at version `2` (it gained the config's `openapi.specs`, which a copy of version 1 does not record, so a client given a spec by name would take its absence for a config with no specs), `@autometa/executor/step-scope`, which is at version `2` (a scope is installed around hooks too and says which it is, which a copy of version 1 does not read: it would collect a hook's `ensure.soft` failures as a step's instead of throwing), and `@autometa/executor/attachment-context`, which is at version `2`: a scope gained a list of the attachments that nothing awaits (the captured console's), which a copy of version 1 does not make, so a process that holds both copies fails with AM1021 when the second loads.

## One deliberate global: `Symbol.metadata`

Decorator metadata (`context.metadata`) hangs off `Symbol.metadata`, which Node does not define, and TypeScript passes metadata to a decorator only when the symbol exists as the decorated class is defined. `@autometa/suite-tree` (the `@inject` and `@injectable` decorators) and `@autometa/dto-builder` therefore define it when they load, as `Symbol.for("Symbol.metadata")`, the symbol esbuild falls back to. A `Symbol.metadata` the runtime or a polyfill already has is kept. It is not state in the table above: it is one well-known symbol, defined the same way by each package, so any copy of either agrees on it. A project that loads a class decorated with `@inject` before it loads `@autometa/suite-tree` (or `@autometa/autometa`) has nothing to define it: a compiler that then gives no metadata makes a private `@inject` accessor an [AM2502](../../reference/technical/error-codes.md#am2502).

## Tests read state the same way

A spec that needs the state of a package reads it through the helper, not by key:

```ts
import { sharedState } from "@autometa/errors";

const stepScope = sharedState<{ getStore(): unknown }>("@autometa/executor/step-scope", 2, "@autometa/executor").read();
```

## Brands

A brand is a registered symbol used as a property of a value (a node, a pack, a table spec), so that a second copy of a package recognises a value the first made. It carries its payload with it and shares nothing, so it needs no version. Its key has the same shape, `@autometa/<package>/<kebab-name>`, and when what it carries changes so that an older copy cannot read it, the brand gets a new name with a number (`@autometa/suite-tree/node@2`): an older copy then meets a value it does not recognise, and refuses it with the error it already has for "this is not a node".

Every brand's key is written in place, in the package that owns it, as `Symbol.for("@autometa/<package>/<kebab-name>")`, and `scripts/seams.spec.ts` checks it. Nine brands took that shape when brand keys took this shape, and they are the only ones that changed name:

| Brand | Key |
| --- | --- |
| Gherkin table spec | `@autometa/gherkin/table-spec` |
| Gherkin doc-string spec | `@autometa/gherkin/doc-string-spec` |
| Pending scenario error | `@autometa/executor/pending` |
| Step data table | `@autometa/executor/step-data-table` |
| Step doc-string | `@autometa/executor/step-doc-string` |
| Step doc-string media type | `@autometa/executor/step-doc-string-media-type` |
| Step runtime helpers | `@autometa/executor/step-runtime` |
| Step metadata | `@autometa/executor/step-metadata` |
| Gherkin error context | `@autometa/errors/gherkin-context` |

Packages are released together, so a copy of a package that predates the rename does not recognise these keys: install the releases of one set together, as with the shared states above.
