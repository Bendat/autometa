---
title: "Read a file from the project's folder"
sidebar_label: "Read a file from the project"
description: "Read a fixture, a spec or a seed file that sits in your project, with a path that is right on every host and from every folder."
slug: /how-to/project/read-a-project-file
---

# Read a file from the project's folder

A step file, a hook or a step can read a file that sits in your project with `fromProject`, and the path is the same on the standalone runtime, Vitest, Jest and Playwright, whatever folder the command was started from.

## Before you start

You have a suite that runs, and a file beside `autometa.config.ts` that a step needs. The café's menu is one: a JSON file at `data/menu.json`, next to the config.

```json title="data/menu.json"
{ "drinks": ["flat white", "espresso", "oat latte"] }
```

## Why not `__dirname` or `process.cwd()`

Each of the usual ways to find a folder is wrong on one host:

| You write | What goes wrong |
| --- | --- |
| `import.meta.url` | It is a syntax error under Jest, which loads your files as CommonJS. |
| `__dirname` | It is not defined under Playwright's ES modules, and on the standalone runtime it points into Autometa's cache folder, where your files are compiled. |
| `process.cwd()` | It is the folder the command was typed in. `pnpm exec autometa run` from `src/` gives a different answer from the same command at the project's root. |

Autometa already knows the project's folder: it is the folder of `autometa.config.ts`, and it records it before it imports your step files, on every host. `projectRoot()` and `fromProject()` give it to you.

## 1. Read the file where a step file loads

`fromProject` resolves its segments against the project's folder and returns an absolute path. A file that a step file imports can read the menu once, as it loads:

```ts title="src/menu.ts"
import { readFileSync } from "node:fs";
import { fromProject } from "@autometa/autometa";

type Menu = { readonly drinks: readonly string[] };

export const menu = JSON.parse(readFileSync(fromProject("data/menu.json"), "utf8")) as Menu;
```

The segments can be given one at a time: `fromProject("data", "menu.json")` is the same path. `projectRoot()` is the folder itself, and so is `fromProject()` with no segments.

## 2. Or read it in a hook or a step

A hook and a step run after the files have loaded, and the folder is still there. Read the file in the step when each scenario should see the file as it is when the scenario runs:

```ts title="src/steps/menu.steps.ts"
import { readFileSync } from "node:fs";
import { fromProject } from "@autometa/autometa";
import { Given } from "../suite";

Given("the menu lists {string}", (drink: string, { ensure }) => {
  const menu = JSON.parse(readFileSync(fromProject("data/menu.json"), "utf8")) as { drinks: string[] };
  ensure(menu.drinks).toContain(drink);
});
```

## 3. Run it from a folder below the project

The folder is the project's, not the working folder. Start the same command from `src/`:

```bash
cd src
pnpm exec autometa run --standalone
```

The run finds `autometa.config.ts` above you, records its folder, and `fromProject("data/menu.json")` reads the same file as it does from the root. The same holds for a run under Vitest (`vitest run --root ..`), Jest (`jest --config ../jest.config.cjs`) and Playwright (`playwright test --config ../playwright.config.ts`).

## Check it worked

The café project from [`examples/cafe-guide`](https://github.com/Bendat/autometa/tree/main/examples/cafe-guide) names its OpenAPI document in the config (`openapi.specs.cafe`), and its client takes that name (`spec: "cafe"`): Autometa reads the file from the project's folder for it, so that file needs no `fromProject` of its own. A test runs the project from `src/`. The summary line is the same as at the project's root:

```text
Environment: default | Total: 20 | Passed: 18 | Held: 1 | Pending: 1
```

## When the file runs before the run

`projectRoot()` and `fromProject()` answer from what Autometa records when a run starts. A script you start with `node`, or a test that Autometa does not load, is not part of a run, and a call there throws [AM1111](../../reference/technical/error-codes.md#am1111):

```text
AM1111: fromProject() needs the project's folder, which Autometa records when a run starts, and it was called before that. Call it from a step, a hook or a file the project loads, during a run, and not from a script or a module that runs on its own.
```

A host's own global setup is the same kind of file: the host runs it before it loads your project, so it cannot count on the answer. A file like that knows where it is, so name the folder from the file. In an ES module (Vitest and Playwright global setups) that is `import.meta.dirname`, and in CommonJS (Jest) it is `__dirname`:

```ts title="vitest.global.ts"
import { join } from "node:path";

export default async function setup() {
  // This file sits in the project's folder, so its own folder is the project's.
  const compose = join(import.meta.dirname, "docker-compose.cafe.yml");
  // ...start the services with it
}
```

[Start services for a run](../running/services-for-a-run.md) shows a helper that takes the folder as an argument, so a fixture passes `fromProject()` and a global setup passes its own folder.

## Related

- [The project's folder](../../reference/api/packages-and-imports.md#the-projects-folder): the signatures and the errors.
- [AM1111](../../reference/technical/error-codes.md#am1111): the diagnostic for a call made outside a run.
- [Structure a project with groups and modules](./monorepos.md): where the config's folder matters most.
