---
title: "Rerun on save"
sidebar_label: "Rerun on save"
description: "Keep a watch open that reruns only the features a saved file reaches."
slug: /how-to/running/rerun-on-save
---

# Rerun on save

While you write a step or a feature, you want the scenarios it affects to run each time you save, and not the other two hundred. `autometa run --watch` does that on the built-in runtime: it watches the project, works out which features a saved file reaches, and runs those.

This page shows how to start the watch, what each kind of save reruns, how to rerun by hand with a key, and what to do when a save does not trigger a run. The exact rules are in [Watch mode](../../reference/technical/cli.md#watch-mode).

## Before you start

You need a suite that runs with `pnpm exec autometa run --standalone`, such as the [café suite](../../guide/part-1/install-and-run.md) of the guide. Under Vitest and Jest, `--watch` hands over to the runner's own watch, which already reruns on save; this page is about the built-in runtime.

## 1. Start the watch

```bash
pnpm exec autometa run --standalone --watch
```

The first run is every feature, as an ordinary `autometa run` would do. When it ends, the watch waits and tells you what it is waiting for:

```text
Feature: Bills
  ✓ Scenario: A bill adds up (6 ms)
Feature: Orders
  ✓ Scenario: A flat white is ordered (1 ms)
Environment: default | Total: 2 | Passed: 2 | Duration: 17 ms

Watching. a all · f failed · Enter again · q quit
```

Everything you pass to `run` applies to the watch. `pnpm exec autometa run --standalone --watch --tags @smoke "features/orders/*.feature"` watches the whole project but only ever reruns smoke scenarios of the orders features.

That includes `--no-exclude` and `--workers`: `pnpm exec autometa run --standalone --watch --workers 4 --no-exclude` reruns on four workers and keeps `test.exclude` out of every run, the first and each rerun. Each rerun is started with every option the first was given, so nothing you passed is dropped after a save.

## 2. Save a step file

Change the step file of the bills, and save it. Autometa waits a tenth of a second for more saves, then reruns the features whose scenarios use that file's steps, and only those:

```text
Feature: Bills
  ✓ Scenario: A bill adds up (5 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 14 ms

Changed: src/steps/bills.steps.ts (1 feature)
Watching. a all · f failed · Enter again · q quit
```

On a terminal the screen is cleared before each rerun, so the last run is always what you see. Where output is not a terminal (a CI log, a file), a line of dashes separates the runs and nothing is cleared.

## 3. Save a helper

A page object or a helper a step imports is not a step file, but a change to it changes the steps that use it. The watch reads which files import which, as the bundle does, and counts the helper as a change to each file that imports it, directly or through other files:

```text
Feature: Orders
  ✓ Scenario: A flat white is ordered (5 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 9 ms

Changed: src/helpers/prices.ts (1 feature)
Watching. a all · f failed · Enter again · q quit
```

A file that registers hooks and no steps is a consumer too. Save `hooks.steps.ts`, which holds a `Before` hook with no tags, and every feature its node feeds reruns, because the hook runs before each of their scenarios. A hook limited by a tag expression reaches the features with a scenario that expression selects, and nothing else:

```ts title="src/steps/hooks.steps.ts"
// Saving this file reruns the features with a @slow scenario.
Before({ tags: "@slow" }, ({ log }) => {
  log("this scenario is slow");
});
```

A run-level hook (`BeforeAll`, `AfterAll`) reaches every feature, and a tag expression the watch cannot read reruns every feature as well, because a rerun that skips a feature it should have run is worse than one that runs too many.

A hook you remove or narrow still counts for the save that changes it. The watch keeps what each file affected in the run before (in the cache folder, under `watch/<session>/consumers.json`), and a save reruns those features as well as the ones the file reaches now. Delete the last hook of `hooks.steps.ts`, or change `@slow` to `@slow and not @tabs`, and the features the hook used to apply to run again, because they are the ones that behave differently without it. The record is that watch's own: each watch makes a session id when it starts and keeps its record in a folder of that name, so two watches of one project, in two terminals, do not overwrite each other. The watch removes the folder when it ends, and the next watch removes any a day old that a killed watch left. When the watch has no record of the run before (a first start, or a cache folder that was cleared), a step file that now registers nothing and that no file imports reruns the whole selection, since there is no telling what it used to affect.

A step file that registers a definition and also exports something another step file imports (a constant, a helper function) reaches the features of both: its own, and the ones of the step files that import it.

The same record applies to the files a helper reaches. A hook that takes its tag expression from a helper (`export const SLOW = "@slow"`, imported by `hooks.steps.ts`) reruns both sets when you change the helper from `@slow` to `@fast`: the features the hook used to apply to, and the ones it applies to now.

A hook registered in a helper that a step file imports (`src/helpers/hooks.ts`, which registers `Before({ tags: SLOW }, ...)` and imports `SLOW` from `src/helpers/tags.ts`) belongs to the same rules wherever you save: changing `hooks.ts`, or `tags.ts` below it, reruns the features the hook applies to, and the ones it applied to before the change, as well as the features of the step file that imports the chain.

Remove a folder of step files, or move it out of the project or into a folder the watch ignores, and the watch counts every file it had seen in that folder as deleted. The files go through the same rules as any deleted file, so the features their definitions served rerun, which is what shows a step that no longer exists. The system reports such a move as the folder alone, so the watch keeps the list of files for each folder it watches. You can rename or move your own folders while the watch runs, on Windows as on macOS and Linux.

A helper that no step, support or event file imports reaches no feature, and the watch says so and goes back to waiting:

```text
Nothing to rerun: src/helpers/notes.ts reaches no feature in the selection.
```

Other files reach more. A feature file is itself. A support file, an event file, the config, `autometa.quarantine.json` and a `.env` file apply everywhere, so every feature in the selection reruns. The table of [what triggers a rerun](../../reference/technical/cli.md#what-triggers-a-rerun) lists each.

## 4. Save while a run is going

A save that arrives during a run does not stop the run. The watch says it is queued, and when the run ends one rerun covers everything saved meanwhile:

```text
1 changed file queued; it reruns when this run ends.
```

A scenario cut off in the middle leaves whatever it was testing in a half-way state, so a run is only ever stopped by Ctrl-C.

## 5. Rerun by hand

On a terminal, these keys work at any time:

| Key | Reruns |
| --- | --- |
| `a` | Every feature in the selection. |
| `f` | The features that failed in their last run, on one process or on workers. A feature stays on the list until a run of it passes. |
| Enter | The set that ran last. |
| `q` | Nothing: it ends the watch, with exit code `0`. |

Use `f` while you fix a failing feature among many: each save of the step file reruns what the save reaches, and `f` brings back the failing ones whenever you want them. Use Enter after you change something a save cannot see, such as a JSON fixture or an OpenAPI document a step reads at run time. Those files do not trigger a rerun, because the watch cannot know which features read them.

Ctrl-C ends the watch with exit code `130`, once the run in progress has ended.

## Check it worked

Save one step file, and read the line above the keys. It names the file and the number of features it reached. If it reached none, the line says which file and why. If a save does nothing at all, the file is one the watch does not look at (a `.json`, a document, anything under `node_modules` or the cache folder), and Enter reruns.

## Services

Every rerun is a whole run in a fresh process, so a run fixture that starts a service starts it again on each save. While you watch, keep the service running outside the run and give the suite its URLs: [the already-running profile](./services-for-a-run.md#6-env-and-the-already-running-profile) starts nothing when env says the services exist.

## Related

- [Watch mode](../../reference/technical/cli.md#watch-mode): the triggers, the ignored folders, the keys and the limits.
- [Verify only what you changed](../checking/verify-your-project.md#verify-only-what-you-changed): the same rules for `autometa verify --changed`.
- [AM3510](../../reference/technical/error-codes.md#am3510): the watch cannot watch the project folder.
