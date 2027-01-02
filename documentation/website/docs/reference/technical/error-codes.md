---
title: "Error codes"
sidebar_label: "Error codes"
description: "Every error code Autometa prints, what it means and how to fix it."
slug: /reference/error-codes
---

# Error codes

Autometa diagnostics carry a stable code, so you can search for it, match it in tooling and look it up here. There is one family: **`AM####`**, from one registry with fixed ranges (below). The descriptive `AUTOMETA_*` codes of the RC releases are [retired](#retired-descriptive-codes): each took the `AM` number the registry had planned for it.

Every section on this page has a stable anchor, the code in lower case: `#am1001`, `#am3101`. Each section says what the code means, which package emits it, what the message looks like, a short way to trigger it, and how to fix it.

Each section carries a **Status**:

- `emitted`: the source emits it today.
- `planned`: reserved by the registry, not emitted yet. The section describes the intent and may change.
- `pending`: implemented in an open pull request, not on `main` yet.
- `retired`: no release emits it any more. The section stays so that a link to it, and a search for the code, still land somewhere, and it says what replaced the code.

A test (`scripts/error-codes.spec.ts`) keeps this page and the source in step: a code in package source needs a section here, and a section marked `emitted` needs a code in the source, and a section marked `retired` must not have one.

## What an error carries

An error is one of two kinds, and only one of them has a code.

- A **diagnostic** says Autometa is used or set up wrongly: a declaration, a config, a selection, the data of a step, a request built wrongly, a file that will not load. It has a code, and a section on this page.
- A **failure** says the thing under test did not do what the scenario expected: an assertion that did not hold, a response with the wrong status, a connection refused, a step that ran out of time. It has no code, because there is nothing to look up: what it carries is the evidence (`matcher`, `actual` and `expected`; `request` and `response`).

Every diagnostic is a `DiagnosticError` from `@autometa/errors`, an `AutomationError` with these fields:

| Field | What it is |
| --- | --- |
| `code` | `AM` and four digits: `AM2507`. |
| `message` | The code, a colon, one space, and the text: `AM2507: State slot "placed" of "api/orders" was read before anything set it in this scenario.` One form, for every diagnostic. |
| `detail` | The text without the code: `State slot "placed" of "api/orders" was read before anything set it in this scenario.` For a caller that adds its own words. |
| `name` | The error's class, as a string: `"SuiteTreeError"`. |
| `exitCode` | Set when the error stops a command: `2` for a usage or config error, `3` for a load error. Absent on an error that fails a step. |
| `docs` | The address of the code's section on this page, `https://bendat.github.io/autometa/docs/reference/error-codes#am2507`. It is a getter, so it is not in the serialised error a test runner prints. |
| `diagnostics` | For an error that stands for several findings (the project's, the preflight's, an OpenAPI spec's): the findings. `code` and `detail` are the first one's, and `message` is the list, one finding to a line. |
| `cause` | What caused it, when there was something. |

The code is in the message on purpose. A test runner prints the message of an error thrown in a step or while a file loads, so a code that was only a property would never reach your CI log, and a test that expects the error can match it: `toThrow(/AM2507/)`.

Catch a diagnostic with `isDiagnosticError`, which answers by shape: an `Error` whose `code` is `AM` and four digits. Do not use `instanceof DiagnosticError` for it: a config file (an ES module) and the CLI (CommonJS) can each hold a copy of the package, and an error built by one is not an `instanceof` the other's class.

```ts title="steps/orders.steps.ts"
import { isDiagnosticError } from "@autometa/autometa/errors";

Given("the orders API is configured", ({ env, skip }) => {
  try {
    void env.ORDERS_API_URL;
  } catch (error) {
    // AM2524: a variable the node declares is missing or does not parse
    if (isDiagnosticError(error) && error.code === "AM2524") {
      skip(`${error.detail} (${error.docs})`);
    }
    throw error;
  }
});
```

### What the CLI prints

The CLI prints a diagnostic that stops a command in one form, whichever command it is. The line is the one a listed finding has, `AM1206 error: <text>`, and a line `See <docs>` follows it, once, for the error's code. An error that stands for several findings prints the list instead of the first line. A load error (exit code `3`) whose cause is an `Error` prints the cause's stack between the two. The exit code is the error's own `exitCode`, or `1` when it has none; anything that is not a diagnostic is a bug, and prints its stack with exit code `1`.

```text
$ autometa run -e staging; echo $?
AM1005 error: Unknown environment "staging". Defined environments: default, ci.
See https://bendat.github.io/autometa/docs/reference/error-codes#am1005
2
```

Under `--json` the same error is a [document](./cli.md#json-documents) on stdout, with the error in `diagnostics` as `{ code, severity: "error", message }`, where `message` is the error's `detail`, and nothing on stderr.

## Ranges

| Range | Covers |
| --- | --- |
| `AM1xxx` | Config and project |
| `AM10xx` | Config and manifest |
| `AM11xx` | Introspection and load limits |
| `AM12xx` | Selection (`-g`, `-m`, paths, tags) |
| `AM13xx` | Environment requirements |
| `AM2xxx` | Discovery, steps and plan-time checks |
| `AM21xx` | Step resolution and feature placement |
| `AM22xx` | Scaffolding |
| `AM23xx` | Step data: declared tables and doc strings |
| `AM24xx` | Tags and modes |
| `AM25xx` | Suite tree: nodes and their declarations |
| `AM3xxx` | Execution |
| `AM31xx` | Events and listeners |
| `AM32xx` | Decorators and DTOs |
| `AM33xx` | Step data conversion |
| `AM34xx` | Reports: reading a run and writing the report file |
| `AM35xx` | Workers (`--workers`) and watch mode (`--watch`): the processes of a standalone run, and `autometa run --watch` |
| `AM36xx` | Performance mode (`autometa perf`): the load's targets, mix and limits |
| `AM37xx` | UI layer (`@autometa/playwright/ui`): declaring and binding pages and components; roles and participants |
| `AM4xxx` | HTTP |
| `AM41xx` | HTTP request building and response reading: `.path`, `.returns`, `.expect`, `.raw`, `.parseAs`, `ensure.http.last` |
| `AM43xx` | HTTP conformance and operation routing |
| `AM44xx` | OpenAPI specs: loading, validation and code generation |
| `AM45xx` | Mapped HTTP steps (`@autometa/http/steps`) |
| `AM5xxx` | Assertions and test quality |
| `AM6xxx` | Lint |
| `AM7xxx` | Test integrity: the quarantine file (`AM70xx`), and later what an agent may and may not change |
| `AM8xxx` | AI runtime |
| `AM9xxx` | Migration and codemod |

The `AM1xxx` sub-ranges and the four named `AM2xxx` codes (`AM2101`, `AM2102`, `AM2103`, `AM2201`) are decided. `AM23xx` and `AM33xx` are taken by the step-data codes below, and `AM24xx` is for tags and modes: `AM2401` is the project model's code for a scenario that asks for something its host lacks, and `AM2402` is a `@failing` or `@fails` tag, which does nothing since 1.0. `AM25xx` is for the suite tree (`defineSuite`, `group`, `module`, and what a node declares). `AM31xx` is for events, listeners and the reports written while a run goes on, `AM32xx` for decorators and DTOs, and `AM34xx` for building the HTML report from a finished run. Other numbers inside a range are assigned when a diagnostic is added. `AM44xx` is for reading OpenAPI specs and generating code from them; the HTTP conformance checks the OpenAPI design plans (response nonconformant, undeclared status) stay in `AM43xx`.

## Exit codes

One table for every command. It documents the intent. The last column says what the CLI returns today, checked against the source (`packages/cli/src/bin.ts`, `packages/cli/src/env/report.ts`, `packages/cli/src/commands/run.ts`, `packages/cli/src/orchestrator/index.ts`, `packages/project/src/diagnostics.ts`).

| Exit code | Meaning | Returned today? |
| --- | --- | --- |
| `0` | Success | Yes |
| `1` | Test failures | Yes, for failed scenarios in the standalone runtime (including a feature that fails before its scenarios run, [AM2112](#am2112) and [AM2108](#am2108)), and for any other unexpected error (an uncaught exception, a runner that could not start). A native runner's own exit code is passed through (see below); Vitest, Jest and Playwright use `1` for failed tests. |
| `2` | Plan, usage or config error | Yes, for a config or project diagnostic (`ProjectError`: [AM1001](#am1001), [AM1004](#am1004)), an environment the config does not define ([AM1005](#am1005)), a selection error the [preflight](./cli.md#the-preflight) finds before a run starts, an invalid tag expression ([AM1206](#am1206)), a feature path typed on the command line that does not exist ([AM1207](#am1207)), an invalid `--format` ([AM1012](#am1012)), an option of `autometa list` that cannot be used ([AM1016](#am1016)), a Playwright selection that names no feature file ([AM1019](#am1019)), a cache folder outside the project that cannot be linked to the project's packages ([AM1023](#am1023)), retries or repeat runs that cannot be used, because no `test.timeout` bounds each attempt ([AM1022](#am1022)), a worker count that is not a number of workers ([AM1024](#am1024)), a `modules.discover` folder that cannot be read ([AM1025](#am1025)), a `modules.titles` key that names no group or module ([AM1026](#am1026)), and a usage error the argument parser reports (an unknown option, a missing argument). |
| `3` | Load error | Yes. Any diagnostic thrown while a project file loads, under its own code ([AM2502](#am2502), [AM4501](#am4501), [AM2313](#am2313), [AM2533](#am2533), and the rest: see [a diagnostic thrown while a file loads](#a-diagnostic-thrown-while-a-file-loads)). [AM1109](#am1109), when a step or support file throws anything else, or fails to compile, while loading: in the [preflight](./cli.md#the-preflight) of `autometa run` (any runner), and in the standalone runtime. [AM1108](#am1108), when a project file calls an Autometa API that needs a running scenario while loading. [AM1021](#am1021), when two Autometa packages in the process disagree about the shape of a state they share (two copies of a package at releases that were not published together). Exit `3` outranks `2` when a run has both, because the load error is usually the cause of the other. A config file that throws while it is being loaded ([AM1002](#am1002)), under any runner, because the CLI loads the config before it starts one. A stale or unreadable manifest ([AM1010](#am1010), [AM1011](#am1011)) is a `ProjectError` with exit code `3` too, raised inside a runner adapter; under a native runner, `autometa run` returns the runner's own code. Not for a config that loads but fails schema validation: that is a different failure and still exits `1` (see [AM1002](#am1002)). |
| `4` | A check found an error, or a warning under `--strict` | Yes: [`autometa verify`](./cli.md#autometa-verify) and [`autometa steps`](./cli.md#autometa-steps) exit `4` for an error without `--strict` (an undefined, ambiguous or out-of-scope step, a table or doc string that does not fit its definition, and, for `verify`, a parameter type that throws on a feature's argument), and for a warning under `--strict`. The [preflight](./cli.md#the-preflight) of `autometa run --strict` exits `4` for the same findings, or a warning; without `--strict` it reports them and the run goes on, because the run is the gate. Information never fails. `--strict` also turns unknown config keys into errors, which exit `2`. |
| `5` | Infra or service setup failure | No |
| `6` | AI decision under `--require-ai-free` | No |
| `7` | Env check partial | Yes, for [`autometa env check`](./cli.md#autometa-env-check): some selected node's env is complete and some is not (a `requires` that is not met, a missing key, or a value that does not parse). |
| `8` | Report gate failed | Yes, for [`autometa coverage openapi`](./cli.md#autometa-coverage-openapi) when a `--threshold` is missed or a `--fail-on` finding is present. The report files are still written. |
| `78` | Env unavailable | Yes, for [`autometa env check`](./cli.md#autometa-env-check): no selected node's env is complete. |
| `130` | Interrupted | Yes, for [`autometa run --watch`](./cli.md#watch-mode) on the standalone runtime, which exits `130` on Ctrl-C once the run in progress has ended. As a native runner's result: a runner killed by a signal is reported as `128` plus the signal number, so `130` for Ctrl+C. A standalone run with [several workers](./cli.md#workers) handles Ctrl-C too: the workers finish the scenario they are in, what had run is reported, and the command exits `130`. |

### A diagnostic thrown while a file loads

Many diagnostics are refused where the declaration is written, which is at the top level of a step, support or event file: [AM2502](#am2502) from the suite tree, [AM4501](#am4501) from a `defineHttpSteps(...)` mapping, [AM2313](#am2313) from a table or doc-string definition, [AM2533](#am2533) for a second root. They are thrown while the file loads, so the file never finishes loading and nothing else it defines is known. Autometa reports such a finding under **its own code and text**, not under [AM1109](#am1109), and it is a load error whatever the code: exit code `3`.

The rule holds for every way of loading the project that Autometa runs itself:

- [`autometa verify`](./cli.md#autometa-verify) and [`autometa steps`](./cli.md#autometa-steps) report it as a finding with the diagnostic's code, its text as the message, the file and the line, and `"details": { "loading": true }` in `--json`. The `counts` and any filter by code see AM4501, not AM1109.
- The [preflight](./cli.md#the-preflight) of `autometa run` prints it with the load errors and stops the run before anything starts. For a file no selected feature can see (`stepScoping: scoped`, a group the run does not use) it is a warning, as AM1109 is.
- The standalone runtime, when it meets the failure itself (`--no-preflight`), stops with the same one line and exit code `3`.
- Vitest, Jest and Playwright print what the file threw, which already names the code, so every way of running names the same code.

```text
$ pnpm exec autometa verify
AM4501 error: steps/orders.steps.ts:3: 'I place an order': unknown key "suceeds" in an action. Did you mean "succeeds"? ...  (steps/orders.steps.ts:3)
Not ok (exit 3).

$ pnpm exec autometa verify --json
{ "diagnostics": [ { "code": "AM4501", "severity": "error", "message": "steps/orders.steps.ts:3: 'I place an order': unknown key ...", "location": { "file": "steps/orders.steps.ts", "line": 3 }, "details": { "loading": true } } ], ... }
```

The line is that of the first stack frame in the file that was loading, when the diagnostic was made there; a diagnostic made in a file that one imports names the importing file and no line. A diagnostic found down the `cause` of another error is reported too. Anything that is not a diagnostic (a `TypeError`, a plain `Error`) stays [AM1109](#am1109), with its stack.

A native runner (Vitest, Jest or Playwright) started by `autometa run` decides the exit code when it fails: the CLI exits with the runner's code unchanged. A runner stopped by a signal exits `128` plus the signal number (before this release the CLI reported success). A runner that cannot be spawned exits `1`. Because a runner's code is passed through, a code such as `2` or `3` from a runner means what that runner documents, not what this table says.

Warnings never change the exit code. A step-data error (`AM23xx`, `AM33xx`) fails the step, so the run reports a test failure and exits `1`. The exception is [AM2313](#am2313), a definition that is not valid: it is thrown when the file loads, so the exit code is `3`, and it is reported under its own code (see [a diagnostic thrown while a file loads](#a-diagnostic-thrown-while-a-file-loads)).

## Code index

| Code | Severity | Package | Status |
| --- | --- | --- | --- |
| [`AM1001`](#am1001) | error | `@autometa/project` | emitted |
| [`AM1002`](#am1002) | error | `@autometa/project` | emitted |
| [`AM1004`](#am1004) | error, warning | `@autometa/project` | emitted |
| [`AM1005`](#am1005) | error | `@autometa/config` | emitted |
| [`AM1006`](#am1006) | warning | `@autometa/cli` | emitted |
| [`AM1007`](#am1007) | error | `@autometa/executor`, `@autometa/config`, `@autometa/cli` | emitted |
| [`AM1010`](#am1010) | error | `@autometa/project` | emitted |
| [`AM1011`](#am1011) | error | `@autometa/project` | emitted |
| [`AM1012`](#am1012) | error | `@autometa/cli` | emitted |
| [`AM1013`](#am1013) | warning | `@autometa/cli` | emitted |
| [`AM1014`](#am1014) | warning | `@autometa/cli` | emitted |
| [`AM1015`](#am1015) | error | `@autometa/project` | emitted |
| [`AM1016`](#am1016) | error | `@autometa/cli` | emitted |
| [`AM1017`](#am1017) | error | `@autometa/cli` | emitted |
| [`AM1018`](#am1018) | error | `@autometa/test-builder` | emitted |
| [`AM1019`](#am1019) | error | `@autometa/cli` | emitted |
| [`AM1020`](#am1020) | error | `@autometa/playwright-loader` | emitted |
| [`AM1021`](#am1021) | error | `@autometa/errors` | emitted |
| [`AM1022`](#am1022) | error | `@autometa/executor` | emitted |
| [`AM1023`](#am1023) | error | `@autometa/cli` | emitted |
| [`AM1024`](#am1024) | error | `@autometa/cli` | emitted |
| [`AM1025`](#am1025) | error | `@autometa/config` | emitted |
| [`AM1026`](#am1026) | error | `@autometa/config` | emitted |
| [`AM1027`](#am1027) | warning | `@autometa/cli` | emitted |
| [`AM1028`](#am1028) | warning | `@autometa/project` | emitted |
| [`AM1029`](#am1029) | error | `@autometa/config` | emitted |
| [`AM1101`](#am1101) | warning | `@autometa/project` | emitted |
| [`AM1102`](#am1102) | warning | `@autometa/project` | emitted |
| [`AM1103`](#am1103) | warning | `@autometa/project` | emitted |
| [`AM1104`](#am1104) | warning | `@autometa/project` | emitted |
| [`AM1105`](#am1105) | warning | `@autometa/project` | emitted |
| [`AM1108`](#am1108) | error | `@autometa/project` | emitted |
| [`AM1109`](#am1109) | error, warning | `@autometa/cli`, `@autometa/project` | emitted |
| [`AM1110`](#am1110) | warning | `@autometa/project` | emitted |
| [`AM1111`](#am1111) | error | `@autometa/project` | emitted |
| [`AM1201`](#am1201) | error | `@autometa/project` | emitted |
| [`AM1202`](#am1202) | error | `@autometa/project` | emitted |
| [`AM1203`](#am1203) | error | `@autometa/project` | emitted |
| [`AM1204`](#am1204) | warning | `@autometa/project` | emitted |
| [`AM1205`](#am1205) | warning | `@autometa/project` | emitted |
| [`AM1206`](#am1206) | error | `@autometa/project`, `@autometa/executor` | emitted |
| [`AM1207`](#am1207) | error | `@autometa/cli` | emitted |
| [`AM2101`](#am2101) | error | `@autometa/project` | emitted |
| [`AM2102`](#am2102) | error | `@autometa/project` | emitted |
| [`AM2103`](#am2103) | error | `@autometa/project` | emitted |
| [`AM2104`](#am2104) | error | `@autometa/project` | emitted |
| [`AM2105`](#am2105) | warning | `@autometa/project` | retired |
| [`AM2106`](#am2106) | warning | `@autometa/project` | emitted |
| [`AM2107`](#am2107) | warning | `@autometa/project` | emitted |
| [`AM2108`](#am2108) | error, warning | `@autometa/project` | emitted |
| [`AM2109`](#am2109) | info | `@autometa/project` | emitted |
| [`AM2110`](#am2110) | error | `@autometa/cli` | emitted |
| [`AM2111`](#am2111) | error | `@autometa/cli` | emitted |
| [`AM2112`](#am2112) | error | `@autometa/project` | retired |
| [`AM2113`](#am2113) | warning | `@autometa/project` | emitted |
| [`AM2114`](#am2114) | warning | `@autometa/project` | emitted |
| [`AM2115`](#am2115) | error | `@autometa/project` | emitted |
| [`AM2201`](#am2201) | warning | not assigned | planned |
| [`AM2301`](#am2301) | error | `@autometa/gherkin` | emitted |
| [`AM2302`](#am2302) | error | `@autometa/suite-tree` | emitted |
| [`AM2303`](#am2303) | error | `@autometa/gherkin` | emitted |
| [`AM2304`](#am2304) | error | `@autometa/gherkin` | emitted |
| [`AM2305`](#am2305) | error | `@autometa/gherkin` | emitted |
| [`AM2306`](#am2306) | error | `@autometa/gherkin` | emitted |
| [`AM2307`](#am2307) | error | `@autometa/gherkin` | emitted |
| [`AM2308`](#am2308) | error | `@autometa/gherkin` | emitted |
| [`AM2309`](#am2309) | error | `@autometa/gherkin` | emitted |
| [`AM2310`](#am2310) | error | `@autometa/gherkin` | emitted |
| [`AM2311`](#am2311) | error | `@autometa/gherkin` | emitted |
| [`AM2312`](#am2312) | error | `@autometa/gherkin` | emitted |
| [`AM2313`](#am2313) | error | `@autometa/gherkin` | emitted |
| [`AM2402`](#am2402) | warning | `@autometa/project` | emitted |
| [`AM2502`](#am2502) | error | `@autometa/suite-tree` | emitted |
| [`AM2503`](#am2503) | error | `@autometa/project` | retired |
| [`AM2504`](#am2504) | error | `@autometa/project` | emitted |
| [`AM2506`](#am2506) | error | `@autometa/project` | emitted |
| [`AM2507`](#am2507) | error | `@autometa/suite-tree` | emitted |
| [`AM2508`](#am2508) | error | `@autometa/suite-tree` | emitted |
| [`AM2509`](#am2509) | error | `@autometa/suite-tree` | emitted |
| [`AM2510`](#am2510) | error | `@autometa/suite-tree` | emitted |
| [`AM2511`](#am2511) | error | `@autometa/suite-tree` | emitted |
| [`AM2512`](#am2512) | error | `@autometa/suite-tree` | emitted |
| [`AM2513`](#am2513) | error | `@autometa/suite-tree` | emitted |
| [`AM2514`](#am2514) | error | `@autometa/suite-tree` | emitted |
| [`AM2515`](#am2515) | error | `@autometa/suite-tree` | emitted |
| [`AM2516`](#am2516) | error | `@autometa/suite-tree` | emitted |
| [`AM2517`](#am2517) | error | `@autometa/suite-tree` | emitted |
| [`AM2518`](#am2518) | error | `@autometa/suite-tree` | emitted |
| [`AM2519`](#am2519) | warning | `@autometa/project` | emitted |
| [`AM2520`](#am2520) | error | `@autometa/suite-tree` | emitted |
| [`AM2521`](#am2521) | error | `@autometa/env` | emitted |
| [`AM2522`](#am2522) | error | `@autometa/suite-tree` | emitted |
| [`AM2523`](#am2523) | error | `@autometa/suite-tree`, `@autometa/project` | emitted |
| [`AM2524`](#am2524) | error | `@autometa/env` | emitted |
| [`AM2525`](#am2525) | error | `@autometa/suite-tree` | emitted |
| [`AM2526`](#am2526) | warning | `@autometa/project` | emitted |
| [`AM2527`](#am2527) | error | `@autometa/suite-tree` | emitted |
| [`AM2528`](#am2528) | error | `@autometa/suite-tree` | emitted |
| [`AM2529`](#am2529) | error | `@autometa/suite-tree` | emitted |
| [`AM2530`](#am2530) | warning | `@autometa/env` | emitted |
| [`AM2531`](#am2531) | warning | `@autometa/project` | emitted |
| [`AM2532`](#am2532) | warning | `@autometa/project` | emitted |
| [`AM2533`](#am2533) | error | `@autometa/suite-tree` | emitted |
| [`AM2534`](#am2534) | error | `@autometa/suite-tree` | emitted |
| [`AM2535`](#am2535) | error | `@autometa/suite-tree` | emitted |
| [`AM2536`](#am2536) | error | `@autometa/suite-tree` | emitted |
| [`AM2537`](#am2537) | error | `@autometa/env` | emitted |
| [`AM2538`](#am2538) | error | `@autometa/suite-tree` | emitted |
| [`AM2539`](#am2539) | error | `@autometa/suite-tree` | emitted |
| [`AM2540`](#am2540) | warning | `@autometa/cli` | emitted |
| [`AM2541`](#am2541) | warning | `@autometa/cucumber-expressions` | emitted |
| [`AM2542`](#am2542) | error | `@autometa/cucumber-expressions` | emitted |
| [`AM3101`](#am3101) | warning | `@autometa/events` | emitted |
| [`AM3102`](#am3102) | warning | `@autometa/executor` | emitted |
| [`AM3103`](#am3103) | warning | `@autometa/cli` | emitted |
| [`AM3104`](#am3104) | warning | `@autometa/cli` | emitted |
| [`AM3105`](#am3105) | warning | `@autometa/messages` | emitted |
| [`AM3106`](#am3106) | warning | `@autometa/messages` | emitted |
| [`AM3107`](#am3107) | warning | `@autometa/executor` | emitted |
| [`AM3201`](#am3201) | error | `@autometa/dto-builder` | retired |
| [`AM3202`](#am3202) | error | `@autometa/dto-builder` | retired |
| [`AM3203`](#am3203) | error | `@autometa/dto-builder` | emitted |
| [`AM3204`](#am3204) | error | `@autometa/dto-builder` | emitted |
| [`AM3205`](#am3205) | error | `@autometa/dto-builder` | emitted |
| [`AM3206`](#am3206) | error | `@autometa/dto-builder` | emitted |
| [`AM3207`](#am3207) | error | `@autometa/dto-builder` | emitted |
| [`AM3301`](#am3301) | error | `@autometa/gherkin` | emitted |
| [`AM3302`](#am3302) | error | `@autometa/gherkin` | emitted |
| [`AM3303`](#am3303) | error | `@autometa/gherkin` | emitted |
| [`AM3401`](#am3401) | error | `@autometa/report` | emitted |
| [`AM3402`](#am3402) | error | `@autometa/report` | emitted |
| [`AM3403`](#am3403) | error | `@autometa/report` | emitted |
| [`AM3510`](#am3510) | error | `@autometa/cli` | emitted |
| [`AM3404`](#am3404) | error | `@autometa/report` | emitted |
| [`AM3405`](#am3405) | error | `@autometa/report` | emitted |
| [`AM3406`](#am3406) | error | `@autometa/report` | emitted |
| [`AM3407`](#am3407) | error | `@autometa/report` | emitted |
| [`AM3408`](#am3408) | error | `@autometa/report` | emitted |
| [`AM3409`](#am3409) | error | `@autometa/report` | emitted |
| [`AM3410`](#am3410) | error | `@autometa/report` | emitted |
| [`AM3411`](#am3411) | error | `@autometa/report` | emitted |
| [`AM3412`](#am3412) | error | `@autometa/report` | emitted |
| [`AM3413`](#am3413) | error | `@autometa/report` | emitted |
| [`AM3414`](#am3414) | warning | `@autometa/report` | emitted |
| [`AM3501`](#am3501) | error | `@autometa/cli` | emitted |
| [`AM3502`](#am3502) | warning | `@autometa/cli` | emitted |
| [`AM3503`](#am3503) | error | `@autometa/cli` | emitted |
| [`AM3504`](#am3504) | warning | `@autometa/cli` | emitted |
| [`AM3601`](#am3601) | error | `@autometa/cli` | emitted |
| [`AM3602`](#am3602) | error | `@autometa/cli` | emitted |
| [`AM3603`](#am3603) | error | `@autometa/cli` | emitted |
| [`AM3604`](#am3604) | error | `@autometa/project`, `@autometa/cli` | emitted |
| [`AM3605`](#am3605) | error | `@autometa/cli` | emitted |
| [`AM3606`](#am3606) | error | `@autometa/cli` | emitted |
| [`AM3607`](#am3607) | error | `@autometa/cli` | emitted |
| [`AM3608`](#am3608) | error | `@autometa/cli` | emitted |
| [`AM3609`](#am3609) | error | `@autometa/cli` | emitted |
| [`AM3610`](#am3610) | error | `@autometa/cli` | emitted |
| [`AM3611`](#am3611) | error | `@autometa/cli` | emitted |
| [`AM3701`](#am3701) | error | `@autometa/playwright` | emitted |
| [`AM3702`](#am3702) | error | `@autometa/playwright` | emitted |
| [`AM3703`](#am3703) | error | `@autometa/playwright` | emitted |
| [`AM3704`](#am3704) | error | `@autometa/playwright` | emitted |
| [`AM3705`](#am3705) | error | `@autometa/playwright` | emitted |
| [`AM3706`](#am3706) | error | `@autometa/playwright` | emitted |
| [`AM3707`](#am3707) | error | `@autometa/playwright` | emitted |
| [`AM4101`](#am4101) | error | `@autometa/http` | emitted |
| [`AM4102`](#am4102) | error | `@autometa/http` | emitted |
| [`AM4103`](#am4103) | error | `@autometa/http` | retired |
| [`AM4104`](#am4104) | error | `@autometa/http` | emitted |
| [`AM4105`](#am4105) | error | `@autometa/http` | emitted |
| [`AM4106`](#am4106) | error | `@autometa/http` | emitted |
| [`AM4107`](#am4107) | error | `@autometa/http` | emitted |
| [`AM4108`](#am4108) | error | `@autometa/http` | emitted |
| [`AM4109`](#am4109) | error | `@autometa/http` | emitted |
| [`AM4110`](#am4110) | error | `@autometa/http` | emitted |
| [`AM4111`](#am4111) | error | `@autometa/http` | emitted |
| [`AM4112`](#am4112) | error | `@autometa/http` | emitted |
| [`AM4113`](#am4113) | error | `@autometa/http` | emitted |
| [`AM4114`](#am4114) | error | `@autometa/http` | emitted |
| [`AM4115`](#am4115) | error | `@autometa/config` | emitted |
| [`AM4320`](#am4320) | error | `@autometa/http` | emitted |
| [`AM4321`](#am4321) | error | `@autometa/http` | emitted |
| [`AM4401`](#am4401) | error | `@autometa/openapi` | emitted |
| [`AM4402`](#am4402) | error | `@autometa/openapi` | emitted |
| [`AM4403`](#am4403) | error | `@autometa/openapi` | emitted |
| [`AM4404`](#am4404) | error, warning | `@autometa/openapi` | emitted |
| [`AM4405`](#am4405) | error, warning | `@autometa/openapi` | emitted |
| [`AM4406`](#am4406) | error, warning | `@autometa/openapi` | emitted |
| [`AM4407`](#am4407) | error, warning | `@autometa/openapi` | emitted |
| [`AM4408`](#am4408) | warning | `@autometa/openapi` | emitted |
| [`AM4409`](#am4409) | error, warning | `@autometa/openapi` | emitted |
| [`AM4410`](#am4410) | error | `@autometa/openapi` | emitted |
| [`AM4411`](#am4411) | error | `@autometa/openapi` | emitted |
| [`AM4412`](#am4412) | error | `@autometa/cli` | emitted |
| [`AM4413`](#am4413) | error | `@autometa/openapi` | emitted |
| [`AM4414`](#am4414) | error | `@autometa/openapi` | emitted |
| [`AM4415`](#am4415) | error | `@autometa/openapi` | emitted |
| [`AM4416`](#am4416) | error | `@autometa/config` | emitted |
| [`AM4417`](#am4417) | error | `@autometa/openapi`, `@autometa/config` | emitted |
| [`AM4418`](#am4418) | error | `@autometa/openapi` | emitted |
| [`AM4419`](#am4419) | error | `@autometa/openapi` | emitted |
| [`AM4501`](#am4501) | error | `@autometa/http` | emitted |
| [`AM4502`](#am4502) | error | `@autometa/http` | emitted |
| [`AM4503`](#am4503) | error | `@autometa/http` | emitted |
| [`AM4504`](#am4504) | error | `@autometa/http` | emitted |
| [`AM4505`](#am4505) | error | `@autometa/http` | emitted |
| [`AM4506`](#am4506) | error | `@autometa/http` | emitted |
| [`AM4507`](#am4507) | error | `@autometa/http` | emitted |
| [`AM4508`](#am4508) | error | `@autometa/http` | emitted |
| [`AM4509`](#am4509) | error | `@autometa/http` | emitted |
| [`AM4510`](#am4510) | error | `@autometa/http` | emitted |
| [`AM5001`](#am5001) | error | `@autometa/assertions` | emitted |
| [`AM5002`](#am5002) | error | `@autometa/assertions` | emitted |
| [`AM5003`](#am5003) | error | `@autometa/cli` | emitted |
| [`AM7001`](#am7001) | error | `@autometa/project` | emitted |
| [`AM7002`](#am7002) | error | `@autometa/project` | emitted |
| [`AM7003`](#am7003) | warning | `@autometa/project` | emitted |
| [`AM7004`](#am7004) | error | `@autometa/project` | emitted |
| [`AM7005`](#am7005) | warning | `@autometa/executor` | emitted |

## Retired descriptive codes

These codes were in the RC releases. Each now has an `AM` code, and the old section stays so that a link to it, and a search for the old code, still land somewhere.

| Old code | Package | Status | Now |
| --- | --- | --- | --- |
| [`AUTOMETA_DEPRECATED_TAG_*`](#autometa_deprecated_tag) | `@autometa/executor` | retired | [`AM2402`](#am2402) |
| [`AUTOMETA_INVALID_DURATION`](#autometa_invalid_duration) | `@autometa/executor` | retired | [`AM1007`](#am1007) |
| [`AUTOMETA_LISTENER_FAILED`](#autometa_listener_failed) | `@autometa/events` | retired | [`AM3101`](#am3101) |
| [`AUTOMETA_SKIPPED_EVENTS_FAILED`](#autometa_skipped_events_failed) | `@autometa/executor` | retired | [`AM3102`](#am3102) |
| [`AUTOMETA_COLLECTION_REPORT_FAILED`](#autometa_collection_report_failed) | `@autometa/cli` | retired | [`AM3103`](#am3103) |
| [`AUTOMETA_MESSAGES_FEATURE_UNREADABLE`](#autometa_messages_feature_unreadable) | `@autometa/messages` | retired | [`AM3105`](#am3105) |
| [`AUTOMETA_MESSAGES_FINISH_FAILED`](#autometa_messages_finish_failed) | `@autometa/messages` | retired | [`AM3106`](#am3106) |
| [`AUTOMETA_DTO_UNSUPPORTED_DECORATOR_TARGET`](#autometa_dto_unsupported_decorator_target) | `@autometa/dto-builder` | retired | [`AM3201`](#am3201) |
| [`AUTOMETA_DTO_DECORATOR_METADATA_MISSING`](#autometa_dto_decorator_metadata_missing) | `@autometa/dto-builder` | retired | [`AM3202`](#am3202) |

A suite that matched an old code (`error.code === "AUTOMETA_INVALID_DURATION"`, a `process.on("warning")` handler that read `warning.code`) matches the new one instead. `InvalidDurationError` and `DtoDecoratorError` are `DiagnosticError`s now, so they are not `TypeError`s any more: catch them with `isDiagnosticError` or by their code.

Environment variables such as `AUTOMETA_CONFIG`, `AUTOMETA_TAGS` and `AUTOMETA_DRY_RUN` are not codes. They are described in the [CLI reference](./cli.md).

## AM1xxx: config and project

### `AM1001` {#am1001}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** No Autometa config was found, or the file named with `-c`/`--config` or `AUTOMETA_CONFIG` does not exist. An explicit path that is missing is an error; the search does not carry on.

**Emitted by.** `@autometa/project` (`packages/project/src/find-config.ts:124` for the search, `:154` for an explicit path). The CLI, the Vitest plugin and the Jest transformer stop with it. The Playwright loader falls back to default step roots when it finds no config.

**Message.**

```text
AM1001 error: Config file not found at "/repo/configs/missing.config.ts" (from the config option).
AM1001 error: No Autometa config file found, starting from "/tmp/empty" and searching up 3 folders (to "/"). Expected autometa.config.{ts,mts,cts,js,mjs,cjs} or autometa.<name>.config.{ts,mts,cts,js,mjs,cjs}. Pass a file with -c/--config or AUTOMETA_CONFIG.
```

**Triggered by.**

```bash
pnpm exec autometa run -c configs/missing.config.ts
echo $?   # 2
```

**Fix.** Create `autometa.config.ts` at the project root, or pass the right file with `-c`. A `-c` path is relative to the folder you run from. See [Config discovery and the project root](./cli.md#config-discovery-and-the-project-root).

### `AM1002` {#am1002}

**Status:** emitted. **Severity:** error. **Exit code:** 3 (`ProjectError.exitCode`), under any runner, because the CLI loads the config before it starts one.

**Meaning.** The config file threw while it was loading: an exception from its own code or from a module it imports (a missing environment variable it insists on, a failed import, a syntax error). The message names the config file and carries the error's message; the cause's stack is printed under it and names the line that threw.

This is not the same as a config that loads but is wrong. A config that fails schema validation (for example `runner: "mocha"`, which `defineConfig` rejects) is reported as the validation error itself, with no `AM` code, and exits `1`. An unknown key is [AM1004](#am1004) (exit `2`), and a file that loads but exports no config is a plain error (exit `1`). Only an exception from the file's own code is AM1002.

**Emitted by.** `@autometa/project` (`configLoadFailure` in `packages/project/src/diagnostics.ts`). The CLI's config loader (`packages/cli/src/loaders/config.ts`) calls it, and so does `loadProject` / `loadProjectSync` in `@autometa/project`, which the Vitest plugin, the Jest transformer and the Playwright loader use to read the config. Every runner therefore reports the same `ProjectError`: the config path in the message, the original error as `cause`, exit code `3`. An error that already carries an `AM` code is passed through, so nothing is wrapped twice.

**Message.**

```text
AM1002 error: The config file "/repo/configs/autometa.throws.config.ts" threw while loading: ORDERS_API_URL is not set
Error: ORDERS_API_URL is not set
    at Object.<anonymous> (/repo/configs/autometa.throws.config.ts:6:9)
```

**Triggered by.**

```ts
// autometa.config.ts
const endpoint = process.env.ORDERS_API_URL;
if (!endpoint) {
  throw new Error("ORDERS_API_URL is not set");
}
export default defineConfig({ default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } } });
```

```bash
pnpm exec autometa run -c configs/autometa.throws.config.ts; echo $?   # AM1002 ..., then 3
```

**Fix.** Fix the error the stack shows. A config file should not do work that can fail beyond building its settings: read optional environment variables with a default instead of throwing, and keep connections and file reads out of it.

### `AM1004` {#am1004}

**Status:** emitted. **Severity:** error, or warning. **Exit code:** 2 for an error, 0 for a warning.

**Meaning.** The config object passed to `defineConfig` has a key Autometa does not know. The schema drops such keys silently, so a misspelling does nothing. A key that looks like a misspelling of a known key is an error with a "did you mean" hint. Any other unknown key is a warning, or an error under `--strict`.

**Emitted by.** `@autometa/project` (`packages/project/src/unknown-keys.ts:93`), printed by `@autometa/cli`. The Vitest plugin, Jest transformer and Playwright loader do not report it.

**Message.**

```text
AM1004 error: Unknown config key "default.modules.stepScopping". Did you mean "default.modules.stepScoping"?
AM1004 warning: Unknown config key "default.experimental" is ignored.
AM1004 error: Unknown config key "default.experimental" (--strict makes unknown keys errors).
```

**Triggered by.**

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    runner: "vitest",
    modules: { stepScopping: "scoped" }, // misspelling of stepScoping
  },
});
```

**Fix.** Correct the key named in the message. If the key is deliberate (for a newer version, say), leave the warning in place and do not use `--strict`. Custom entries under `roots` are valid and never reported.

### `AM1005` {#am1005}

**Status:** emitted. **Severity:** error. **Exit code:** 2 (`exitCode` on the error, a `DiagnosticError`), under every command that takes `-e` or `--environment`.

**Meaning.** The command selected an environment (`-e <name>`, `--environment`, or `AUTOMETA_ENVIRONMENT`) that the config does not define. The config defines `default` and each name in `environments`; a name that is none of them stops the command before anything starts. Only `default` can be selected without an entry. The message lists the defined names, and when the name is a typo away from one of them (one or two edits, for a short name), it suggests that name.

**Emitted by.** `@autometa/config` (`unknownEnvironmentError` in `packages/config/src/config.ts`), raised by `Config.resolve()`. Every command that loads the config calls it, so `run`, `verify`, `steps`, `list` and the runner adapters all report the same message. The error has no stack in the CLI output: the command prints the message and exits `2`.

**Message.**

The message of the error, as a test runner prints it when a runner resolves the config itself:

```text
AM1005: Unknown environment "staging". Defined environments: default, ci.
AM1005: Unknown environment "stagin". Did you mean "staging"? Defined environments: default, staging.
```

Every command prints it as a finding, with the `See` line after it, and exits `2`:

```text
AM1005 error: Unknown environment "staging". Defined environments: default, ci.
See https://bendat.github.io/autometa/docs/reference/error-codes#am1005
```

Under `--json` it is the head's `diagnostics`, with the text in `message`.

**Triggered by.**

```ts title="autometa.config.ts"
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
  environments: { ci: { test: { tagFilter: "@smoke" } } },
});
```

```bash
pnpm exec autometa run -e staging; echo $?   # AM1005 error: Unknown environment "staging". Defined environments: default, ci., a See line, then 2
```

**Fix.** Use one of the names the message lists, or add the environment to `environments` in the config. Check the spelling of a name that comes from `AUTOMETA_ENVIRONMENT` in your CI settings. The environments are described in the [CLI reference](./cli.md#environments-profiles).

### `AM1006` {#am1006}

**Status:** emitted. **Severity:** warning (temporary). **Exit code:** 0.

**Meaning.** A relative path in the config now resolves against the config file's folder (the project root), not the folder you ran from, and a different file or folder exists at the old place. One warning per run names the first path and says how many others moved.

**Emitted by.** `@autometa/cli` (`packages/cli/src/utils/root-transition.ts:112`); the code constant lives in `@autometa/project`. It is removed in a later minor release.

**Message.**

```text
AM1006 warning: roots.features entry "features" now resolves against the config file's folder ("/repo"), not the working folder ("/repo/app"): it was "/repo/app/features" and is now "/repo/features". 1 other path changed the same way. Run from the config's folder or move the path. This warning is temporary.
```

**Triggered by.**

```bash
cd /repo/app          # has its own features/ folder
pnpm exec autometa run   # config is in /repo, roots.features is "features"
```

**Fix.** Run from the config's folder, change the path in the config (`"app/features"`), or move the folder.

### `AM1007` {#am1007}

**Status:** emitted. **Severity:** error. **Exit code:** 1 for a timeout (the step or hook that has it fails); 2 for `--duration`. It replaces `AUTOMETA_INVALID_DURATION`.

**Meaning.** A timeout, or a duration under `perf`, is not a duration. A timeout accepts a number of milliseconds, or a string such as `'500ms'`, `'30s'`, `'2m'`, `'1.5h'`; a duration under `perf` also takes hours, minutes and seconds together (`'1m30s'`): see [Durations under `perf`](./configuration.md#durations-under-perf).

**Emitted by.** `@autometa/executor` (`packages/executor/src/timeouts.ts`, class `InvalidDurationError`, a `DiagnosticError`), `@autometa/config` (in the message of a refused `perf` key) and `@autometa/cli` (`autometa perf --duration`).

**Message.**

```text
AM1007: Timeout "30sec" of "When the nightly report is generated" is not a duration: use a number of milliseconds or a string such as '500ms', '30s', '2m' or '1h'
```

**Triggered by.**

```ts title="src/steps/reports.steps.ts"
import { When } from "../suite";

// A suite tree types a step's timeout as a number of milliseconds, so a string reaches the executor only through
// a cast or untyped code.
When("the nightly report is generated", { timeout: "30sec" as never }, async ({ app }) => {
  await app.reports.waitForNightly();
}); // the step fails when it runs: "30sec" is not a duration
```

Use `30_000` instead. A scenario's or the config's `test.timeout` also accepts `"30s"` or `{ duration: 30, unit: "s" }`. Catching it in code: the error is an `InvalidDurationError`, exported from `@autometa/executor`, and a `DiagnosticError`, so `isDiagnosticError(error) && error.code === "AM1007"` holds. It is not a `TypeError`.

The same error comes from a scenario or hook timeout, or from `test.timeout` when it reaches the executor (`Timeout "30sec" of config \`test.timeout\` ...`). Config validation may reject a malformed `test.timeout` earlier.

**Under `perf`.** A config whose `perf` has a duration that is not one is refused as it loads, with the key's path and this message:

```text
AM1007: "1 minute" is not a duration: use a number of milliseconds or a string such as '500ms', '30s', '1.5h' or '1m30s'
```

**Fix.** Use a unit the grammar accepts: `ms`, `s`, `m` or `h`, for example `"30s"`.

### `AM1010` {#am1010}

**Status:** emitted. **Severity:** error. **Exit code:** 3 (`ProjectError.exitCode`). A native runner reports its own code for the failed run.

**Meaning.** The manifest is stale. Either a runner worker imported the step files and the step definitions they registered differ from the ones the manifest lists (a definition is missing, or one is registered that the manifest does not list), or the step roots' globs, which the manifest records, now match other files than the manifest lists: a step file was added, or one it lists is gone. Only manifests that list step definitions are checked. The definitions comparison covers the files the worker actually imported, and leaves out the steps of step packs: a pack's step is registered by the node that attaches the pack, not by the pack's file, so a worker that loads the file without importing every such node would otherwise see steps "missing". The glob comparison covers the whole project, once per process. A step file edited, added or deleted after the manifest was written is the usual cause. The same code is raised for a manifest that records bindings for a feature and has none for one of its step lines (the feature was edited since). The Vitest, Jest and Playwright adapters and the standalone runtime all make these checks.

**Emitted by.** `@autometa/project` (`bind` in `packages/project/src/runtime/bind.ts` called by `featureEntry`), and `@autometa/test-builder` for a step line the recorded bindings do not cover.

**Message.**

```text
AM1010 error: The manifest at "/repo/node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json" is stale: 1 step definition it lists was not registered, and 1 registered that it does not list. These files changed since it was written: src/steps/orders.steps.ts. Run the command through `autometa run` again to write a new manifest.
```

A step file added after the manifest was written reads:

```text
AM1010 error: The manifest at "/repo/node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json" is stale: 1 step file matched by the step roots was added since it was written. These files changed since it was written: src/steps/refunds.steps.ts. Run the command through `autometa run` again to write a new manifest.
```

A step line of an edited feature that the manifest has no binding for reads:

```text
AM1010: the manifest at "/repo/node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json" is stale: it records no binding for "And the customer is emailed" (features/orders/refund.feature:10), so the feature changed after it was written. Run the command through `autometa run` again to write a new manifest.
```


**Triggered by.**

```bash
pnpm exec autometa run                      # writes the manifest, starts the runner
sed -i 's/orders are listed/orders are shown/' src/steps/orders.steps.ts   # change a step expression
AUTOMETA_MANIFEST=node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json pnpm exec vitest run                        # the feature fails with AM1010; Vitest reports its own exit code

touch src/steps/refunds.steps.ts            # or: add a step file the step roots match
AUTOMETA_MANIFEST=node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json pnpm exec vitest run                        # AM1010 again, naming the new file
```

**Fix.** Run through `autometa run` again, which writes a new manifest. Or unset `AUTOMETA_MANIFEST`, so the runner resolves the project itself from the files on disk. See [Running without the CLI](../../concepts/for-tool-authors/running-without-the-cli.md).

### `AM1011` {#am1011}

**Status:** emitted. **Severity:** error. **Exit code:** 3 (`ProjectError.exitCode`). A native runner reports its own code for the failed run.

**Meaning.** The manifest named by `AUTOMETA_MANIFEST` cannot be used: the file is missing or unreadable, it is not JSON, or it does not declare the schema `autometa.project/v1` (it was written by a different major version of Autometa).

**Emitted by.** `@autometa/project` (`readManifest` in `packages/project/src/manifest.ts`, called by `getProject`).

**Message.**

```text
AM1011 error: The manifest at "/repo/.autometa/missing.json" cannot be used: the file cannot be read (ENOENT). It was named by AUTOMETA_MANIFEST. Run the command through `autometa run` again, or unset AUTOMETA_MANIFEST so the runner resolves the project itself.
```

**Triggered by.**

```bash
AUTOMETA_MANIFEST=.autometa/missing.json pnpm exec vitest run   # stops at startup with AM1011
```

**Fix.** Check the path. A manifest left from an older Autometa is replaced by running through `autometa run`. To work without a manifest, unset `AUTOMETA_MANIFEST`.

### `AM1012` {#am1012}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** The value of `--format` is not valid. The run stops before any scenario starts, whichever runner would follow. The only format is `messages`, optionally with a path (`messages:reports/run.ndjson`). An unknown format, an empty path (`messages:`) and `messages` given twice are errors.

**Emitted by.** `@autometa/cli` (`packages/cli/src/utils/messages-output.ts`, `FormatOptionError`).

**Message.**

```text
AM1012 error: Unsupported format "junit" (from --format junit:report.xml). The only supported format is "messages", for example --format messages:reports/run.ndjson.
AM1012 error: The format "messages" has an empty path (from --format messages:). Give a file, for example --format messages:reports/run.ndjson, or leave out the colon to use reports/run.ndjson.
AM1012 error: The format "messages" is given more than once. Pass --format messages:<path> a single time.
```

**Triggered by.**

```bash
pnpm exec autometa run --standalone --format junit:report.xml
echo $?   # 2
```

**Fix.** Use `--format messages` or `--format messages:<path>`. See [Cucumber Messages](./messages.md).

### `AM1013` {#am1013}

**Status:** emitted. **Severity:** warning. **Exit code:** none; the run goes on.

**Meaning.** `autometa run` could not write the project manifest it hands to Vitest, Jest or Playwright (the cache folder is read-only, the disk is full, or the path is not a folder). Nothing is lost: no `AUTOMETA_MANIFEST` is set, so each worker resolves the project itself from the config, as it does when you start the runner without the CLI. Only the saving a manifest brings (one load instead of one per worker) is given up.

**Emitted by.** `@autometa/cli` (`prepareRunManifest` in `packages/cli/src/utils/project-manifest.ts`).

**Message.**

```text
AM1013 warning: Could not write the project manifest (EACCES: permission denied, mkdir '/repo/node_modules/.cache/autometa/manifests'). The runner will resolve the project itself from the config, as it does without `autometa run`.
```

**Triggered by.**

```bash
chmod -R a-w node_modules/.cache/autometa
pnpm exec autometa run                 # warns, then runs the tests
```

**Fix.** Make the cache folder writable, or point it somewhere that is: `AUTOMETA_CACHE_DIR=/tmp/autometa-cache pnpm exec autometa run`. See [The project manifest](./cli.md#the-project-manifest).

### `AM1014` {#am1014}

**Status:** emitted. **Severity:** warning. **Exit code:** none; the run goes on (4 under `--strict`).

**Meaning.** The [preflight](./cli.md#the-preflight) of `autometa run` could not finish, for a reason that is not a project error: a feature file that does not parse, for example. The preflight never stops a run that would have worked without it, so it says so and the run goes ahead, and the runner reports the problem as it always has.

**Emitted by.** `@autometa/cli` (`runPreflight` in `packages/cli/src/preflight/index.ts`).

**Message.**

```text
AM1014 warning: The preflight could not check the project, so the run goes ahead without it: Failed to parse gherkin content
```

The same code, with "the env of the selected nodes" in place of "the project", is printed when a `.env` file does not parse ([AM2524](#am2524)): the preflight cannot say which nodes would fail, and the run goes on to fail where it fails. [`autometa env check`](./cli.md#autometa-env-check) stops on that file instead, with exit code `2`.

**Triggered by.**

```bash
pnpm exec autometa run     # a feature file has a table whose rows have different widths
```

**Fix.** Fix the error in the message. To see what the preflight skipped, run [`autometa steps`](./cli.md#autometa-steps). `--no-preflight` skips the preflight entirely.

### `AM1015` {#am1015}

**Status:** emitted. **Severity:** error. **Exit code:** `3`.

**Meaning.** A host that loads synchronously called `featureEntrySync` with a `load` function that returned a promise. A synchronous host (Jest's transform output, Playwright in CommonJS mode) cannot wait for the import, and collecting from a promise would register nothing. The error names the file; use `featureEntry` where the host can wait, or pass a loader that returns the module's exports (`require`).

**Emitted by.** `@autometa/project` (`featureEntrySync`, `packages/project/src/runtime/feature-entry.ts`).

**Message.**

```text
AM1015 error: featureEntrySync: loading "steps/orders.steps.ts" returned a promise. A synchronous host must pass a loader that returns the module's exports (require); use featureEntry where the host can wait.
```

**Triggered by.**

```ts
import { featureEntrySync } from "@autometa/project/runtime";

featureEntrySync("features/orders.feature", (file) => import(file)); // import() returns a promise
```

**Fix.** Pass `require`, or call the asynchronous `featureEntry`.

### `AM1016` {#am1016}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** An option of [`autometa list`](./cli.md#autometa-list) has a value it cannot use, or two options cannot be combined: an unknown `--format`, an unknown `--by`, `--json` with another `--format`, `--by group` or `--by module` outside `--format github-matrix`, a `--shards` value that is not a whole number of 1 or more, or `--shards` with `--by group` or `--by module`. Nothing is written to stdout.

**Emitted by.** `@autometa/cli` (`packages/cli/src/commands/list.ts`).

**Message.**

```text
AM1016 error: Unknown --format "yaml". Use one of: text, json, github-matrix.
AM1016 error: Invalid --shards "0". Use a whole number of 1 or more, for example --shards 4.
AM1016 error: --shards splits feature files, so it cannot be combined with --by group or --by module.
```

**Triggered by.**

```bash
pnpm exec autometa list --format github-matrix --shards 0
echo $?   # 2
```

**Fix.** Use one of the values the message lists, or drop the option that conflicts. See [`autometa list`](./cli.md#autometa-list).

### `AM1017` {#am1017}

**Status:** emitted. **Severity:** error. **Exit code:** `2`.

**Meaning.** `autometa verify --changed` or `--since <ref>` could not learn what changed, because git could not answer: the project is not in a git work tree, `git` is not installed, the ref is not a commit, or the repository has no commits yet and no ref was given. The command stops at the `parse` stage; nothing else is checked, because a guess at the changed files would verify the wrong features.

**Emitted by.** `@autometa/cli` (`autometa verify`, `packages/cli/src/verify/changed.ts`).

**Message.**

```text
AM1017 error: "no-such-ref" is not a commit in this repository, so --since cannot compare against it.
```

**Triggered by.**

```bash
autometa verify --since no-such-ref
```

**Fix.** Run the command inside the repository, check the ref (`git rev-parse --verify <ref>`), fetch it in CI (`fetch-depth: 0` for `actions/checkout`), or drop `--changed` to verify the whole project.

### `AM1018` {#am1018}

**Status:** emitted. **Severity:** error. **Exit code:** none: a `RecordedBindingError` with `AM1018` has no `exitCode`. It fails one scenario, so it is an ordinary test failure under every runner (the standalone runtime exits `1`, and Vitest, Jest and Playwright report their own failed-test code), as a step that throws is. It is not a load error: the rest of the run goes ahead. A step with no binding at all, [AM1010](#am1010), is the load error (exit `3`).

**Meaning.** A definitions manifest records which definition each step of each feature is bound to (the plan the preflight made), and a worker runs that definition instead of matching the step again. This is raised when the worker cannot run the recorded one: the definition is not in the steps environment of the scenario (its file was not imported by this runner, or the environment does not register it), its keyword is not the step's (a `Given` edited into a `Then`, with a `Then` definition of the same text available), or its expression does not match the step's text (the feature was edited since, so its lines moved). `And`, `But` and `*` take a definition of any keyword, as they do when a worker matches. The worker never picks another definition instead, because the other workers and the Messages stream would then disagree about which definition ran. The scenario fails at that step, with this code, when it reaches it; the rest of the file runs. A step with no recorded binding at all is [AM1010](#am1010).

**Emitted by.** `@autometa/test-builder` (`executeRecordedBindings` in `packages/test-builder/src/internal/test-plan-builder.ts`, as a `RecordedBindingError`).

**Message.**

```text
AM1018: the manifest at "/repo/node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json" binds "Given a customer has a paid order" (features/orders/refund.feature:4) to the step definition 3f9a1c0b7d21, but the steps environment of scenario 'A customer is refunded' does not have it: its file was not imported by this runner, or the environment does not register it. If the file was added or moved since the manifest was written, run the command through `autometa run` again to write a new manifest.
```

An edited feature reads:

```text
AM1018: the manifest at "/repo/node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json" binds "When the customer removes a coffee" (features/cart.feature:4) to When /the customer adds a coffee/ (a41c88e02f6d), which does not match that text: the feature file has changed since the manifest was written. Run the command through `autometa run` again to write a new manifest.
```

**Triggered by.**

```bash
pnpm exec autometa run                                   # writes the manifest, with its bindings
sed -i 's/adds a coffee/removes a coffee/' features/cart.feature   # a step now matches another definition
AUTOMETA_MANIFEST=node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json pnpm exec vitest run   # the scenario fails at that step with AM1018
```

**Fix.** Run through `autometa run` again, which plans the project and writes a new manifest. Or unset `AUTOMETA_MANIFEST`, so the runner resolves the project itself and matches each step. If the manifest is current, the plan and the runner disagree about which steps are visible (for example a step file the adapter does not load, such as a `roots.support` file under an adapter that skips support roots): fix the project so every file that registers steps is loaded by every runner.

### `AM1019` {#am1019}

**Status:** emitted. **Severity:** error. **Exit code:** `2`.

**Meaning.** `autometa run` under the Playwright runner was given feature paths, folders or globs, and none of them names a `.feature` file. Playwright is not started: a run with no tests would pass, so a typo in a path would look like success. A folder that exists is read literally, glob characters included (`features/[api]` is that folder, not a character class); a path that does not exist is read as a glob. The paths select among the features the project's Playwright spec files import; they do not add features Playwright does not know.

**Emitted by.** `@autometa/cli` (`selectedFeatureFiles` in `packages/cli/src/orchestrator/index.ts`).

**Message.**

```text
AM1019 error: No feature files match "features/odrers". With the Playwright runner, `autometa run` selects among the features your Playwright spec files import.
```

**Triggered by.**

```bash
pnpm exec autometa run features/odrers      # a typo: no such folder, and as a glob it matches nothing
```

**Fix.** Check the path (`pnpm exec autometa list` prints every feature file the project has), quote a glob so the shell does not expand it first (`"features/**/*.feature"`), or run without paths to select every feature the spec files import.

### `AM1020` {#am1020}

**Status:** emitted. **Severity:** error. **Exit code:** Playwright's own (`1`): the loader throws while a spec file imports a feature, so Playwright reports the spec file as failed to load.

**Meaning.** The feature selection named by `AUTOMETA_FEATURES` cannot be used: the file is missing or unreadable, or it is not a JSON list of feature file paths. `autometa run` under the Playwright runner writes this file for each run that selects features, points `AUTOMETA_FEATURES` at it, and removes it when Playwright exits. The list travels in a file because a large selection would pass the size limit of one environment variable. You only see this code when the variable is set by hand, or left over in a shell after a run.

**Emitted by.** `@autometa/playwright-loader` (`readSelection` in `packages/playwright-loader/src/selection.ts`).

**Message.**

```text
AM1020 error: The feature selection at "/tmp/autometa-features-x1Yz/features.json" cannot be used: the file cannot be read (ENOENT). It was named by AUTOMETA_FEATURES, which `autometa run` sets to a file it writes for the run and removes afterwards.
AM1020 error: The feature selection at "/repo/selection.json" cannot be used: it is not a JSON list of feature file paths. It was named by AUTOMETA_FEATURES, which `autometa run` sets to a file it writes for the run.
```

**Triggered by.**

```bash
AUTOMETA_FEATURES=/tmp/gone.json pnpm exec playwright test   # stops loading with AM1020
```

**Fix.** Select features through `autometa run` (`pnpm exec autometa run features/orders`), which writes the file for you. When calling Playwright yourself, unset `AUTOMETA_FEATURES` to run every feature the spec files import, or point it at a JSON file such as `["/repo/features/orders/refund.feature"]`.

### `AM1021` {#am1021}

**Status:** emitted. **Severity:** error. **Exit code:** 3 (a load error: the process cannot be trusted to run what it loaded).

**Meaning.** Two Autometa packages in one process disagree about the shape of a state they share, so one of them was about to read or write something the other made differently. Some state is process-wide so that every copy of a package, and the packages that read it without importing it, see the same one: the suite tree's registry, the event bus, the executor's step scope, the flag that says a project is loading, and so on ([the list](../../concepts/for-tool-authors/shared-state.md)). Each is kept with a version, and the owner raises the version when it changes the shape of the value in a way an older copy cannot use. The package that finds the mismatch, whether it reads or writes, throws this at the call that found it, and leaves the state as it was: a reader that guessed would report a project with no nodes, and a writer that carried on would corrupt what the other package holds.

It means the install holds two releases of Autometa packages that were not published together: for example `@autometa/project` from before a change to the registry and `@autometa/suite-tree` from after it, or two copies of `@autometa/suite-tree` at different versions (one a dependency of a library that pins its own).

**Emitted by.** `@autometa/errors` (`sharedState` in `packages/errors/src/shared-state.ts`), for every package that keeps or reads a shared state.

**Message.**

```text
AM1021: Two Autometa packages in this process disagree about "@autometa/suite-tree/registry": @autometa/suite-tree keeps version 2 of it and @autometa/project expects version 1. Install releases that were published together: run "pnpm why @autometa/suite-tree" (or "npm ls @autometa/suite-tree") to see what brings each, then update or dedupe.
```

It names the state, the package that keeps it and its version, and the package that found the mismatch and the version it expects. `autometa verify` prints it as one line, `AM1021 error: ...`, then the `See` line, and exits `3`.

**Triggered by.** Two copies of a package at different versions of one shared state. In a repository, with `@autometa/suite-tree` at a release that keeps version 2 of its registry and `@autometa/project` at one that expects version 1:

```bash
pnpm exec autometa verify   # AM1021 error: Two Autometa packages in this process ...   (exit code 3)
```

**Fix.** Run the command the message names (`pnpm why @autometa/suite-tree`, or `npm ls @autometa/suite-tree`) to see which packages bring each version, then update the Autometa packages together so that they come from releases published together, or dedupe the one that is held back (`pnpm dedupe`, or an `overrides` entry that pins one version). Do not try to catch it: the process holds two incompatible copies of the state.

### `AM1022` {#am1022}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** Retries or repeat runs were asked for and cannot be used. Two causes: there is no `test.timeout` to bound each attempt, or the count is not a whole number. With [`test.retries`](./configuration.md) above `0` (or `--retries`, or `AUTOMETA_RETRIES`), or [`test.repeat`](./configuration.md) above `1` (or `--repeat`, or `AUTOMETA_REPEAT`), Autometa runs a scenario again inside the host's one test, and it holds each attempt to the scenario's timeout. Without `test.timeout` there is no bound of its own, so the host's default (5 seconds on Vitest and Jest) would cut the loop short with an error that names neither the retries nor the timeout. Autometa refuses the config instead of choosing a timeout for you, because a default of its own would change every suite that has none. A count that is not a whole number (`AUTOMETA_RETRIES=two`, or `AUTOMETA_REPEAT=0`, since a scenario runs at least once) is refused for the same reason: a retry count that is silently ignored is a suite that is less careful than its author thinks.

**Emitted by.** `@autometa/executor` (`resolveRetries`, `assertRetriesHaveTimeout`, `resolveRepeat` and `assertRepeatHasTimeout` in `packages/executor/src/run-options.ts`). `autometa run` checks before it starts anything, so the error comes with exit code `2` before any runner or service starts. A host started directly (`vitest run`, with `AUTOMETA_RETRIES` set or `test.retries` in the config) raises it when the feature registers, so the feature fails to load with the same message.

**Message.**

```text
AM1022: test.retries is 2 but no test.timeout is set. Each attempt is bounded by the scenario's timeout, so retries need one: set test.timeout in the config (for example test: { timeout: "30s" }).
AM1022: --retries is 1 but no test.timeout is set. Each attempt is bounded by the scenario's timeout, so retries need one: set test.timeout in the config (for example test: { timeout: "30s" }).
AM1022: AUTOMETA_RETRIES must be a whole number of retries, 0 or more (it is "two").
AM1022: test.repeat is 20 but no test.timeout is set. Each attempt of each repetition is bounded by the scenario's timeout, so repeating needs one: set test.timeout in the config (for example test: { timeout: "30s" }).
AM1022: AUTOMETA_REPEAT must be a whole number of repetitions, 1 or more (it is "0").
```

The first words after the code name where the count came from: `test.retries`, `--retries` or `AUTOMETA_RETRIES`, or `test.repeat`, `--repeat` or `AUTOMETA_REPEAT`.

**Triggered by.** A config with `test.retries` (or a `test.repeat` above `1`) and no `test.timeout`, or `autometa run --retries 2` (or `--repeat 20`) over a config with no `test.timeout`:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts"] },
    test: { retries: 2 },
  },
});
```

```bash
pnpm exec autometa run; echo $?   # AM1022: test.retries is 2 but no test.timeout is set. ..., then 2
```

**Fix.** Set `test.timeout` in the config, the longest a single attempt may take:

```ts title="autometa.config.ts"
test: { retries: 2, timeout: "30s" },
```

The host's test then gets that timeout for every attempt it may make and for every wait for an abandoned attempt to clean up (`150s` here: three attempts and two waits of `30s`), and each attempt is held to `30s`. With `test.repeat` the host's test gets the scenario's timeout for every attempt of every repetition and every wait between them (`test: { repeat: 3, timeout: "30s" }` gives `150s`: three attempts and two waits). For a malformed count, pass a whole number: `autometa run --retries 2`, `autometa run --repeat 20`. Retries of `0` and a repeat of `1` need no timeout.

### `AM1023` {#am1023}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** Autometa compiles your config and step files into its cache folder, and leaves the packages they import (`@autometa/*`, `@cucumber/*`, `p-limit` and anything in `builder.external`) out of what it bundles, so Node finds them by name when the compiled code runs, looking in the `node_modules` folders above the file. The default cache folder, `node_modules/.cache/autometa`, is inside the project's `node_modules`, so they are found. A cache folder anywhere else (`AUTOMETA_CACHE_DIR` in the OS temp folder, a CI cache) is not, so Autometa makes `node_modules` in the folder it compiles into a link to the project's `node_modules` (and, when the project takes packages from more than one, a link to each, in `in/` folders inside it: see [Cache directory configuration](./cli.md#cache-directory-configuration)). This error means it cannot: such a folder already has a `node_modules` that is not the project's (a real folder, or a link to another place), or the link could not be created (for example the folder is read-only). Autometa never replaces what is there.

**Emitted by.** `@autometa/cli` (`ensureProjectModulesReachable` in `packages/cli/src/compiler/module-cache-link.ts`), when it loads the config and when the standalone runtime bundles the step files.

**Message.**

```text
AM1023: /ci/cache/configs/3f9a1c0d2b/node_modules is a folder, not the project's packages in /repo/node_modules, so code Autometa compiles there cannot find them. Remove it, or use another cache folder (--cache-dir, AUTOMETA_CACHE_DIR).
AM1023: Could not link /ci/cache/modules/cjs/3fa9c1-48213-9be07a21/node_modules to the project's packages in /repo/node_modules (EACCES: permission denied, symlink '/repo/node_modules' -> '/ci/cache/modules/cjs/3fa9c1-48213-9be07a21/node_modules'). Use a cache folder inside the project, or one Autometa can write a link in.
```

**Triggered by.** A cache folder outside the project whose compile folders hold a `node_modules` of their own, or that Autometa cannot write to:

```bash
AUTOMETA_CACHE_DIR=/ci/cache pnpm exec autometa run --standalone; echo $?   # 2
```

**Fix.** Remove the `node_modules` the message names, or use another cache folder (`--cache-dir`, `AUTOMETA_CACHE_DIR`), or leave the default. See [Cache directory configuration](./cli.md#cache-directory-configuration).

### `AM1024` {#am1024}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** `AUTOMETA_WORKERS` is not a number of workers. The standalone runtime runs feature files on [workers](../../concepts/how-a-run-works.md#running-on-workers) when `test.workers`, `--workers` or `AUTOMETA_WORKERS` asks for more than one, and a count is a whole number of `1` or more, or `auto` (half the processors, at least `1`). The check runs before anything starts, whichever runner the project uses, so a typo is found before a service or a runner is started. The same words refuse a bad `--workers` (the argument parser reports it as a usage error, exit code `2`) and a bad `test.workers` (the config is refused when it loads).

**Emitted by.** `@autometa/cli` (`resolveWorkers` in `packages/cli/src/runtime/workers/settings.ts`, called by `autometa run`).

**Message.**

```text
AM1024: AUTOMETA_WORKERS must be a whole number of workers, 1 or more, or "auto" (it is "many").
error: option '--workers <n|auto>' argument 'many' is invalid. it must be a whole number of workers, 1 or more, or "auto".
```

**Triggered by.**

```bash
AUTOMETA_WORKERS=many pnpm exec autometa run --standalone; echo $?   # AM1024: ..., then 2
pnpm exec autometa run --standalone --workers 0; echo $?              # error: option '--workers <n|auto>' argument '0' is invalid. ..., then 2
```

**Fix.** Give a whole number, or `auto`:

```bash
AUTOMETA_WORKERS=4 pnpm exec autometa run --standalone
pnpm exec autometa run --standalone --workers auto
```

### `AM1025` {#am1025}

**Status:** emitted. **Severity:** error. **Exit code:** 2 (`exitCode` on the error, a `DiagnosticError`), under every command that loads the config.

**Meaning.** `modules.discover` names a folder that cannot be read: it does not exist, it is a file, or the code that resolved the config was not told which folder the config is in. `modules.discover` is relative to the config's folder, like every other path in the config, so a missing folder is nearly always a typo or a folder that has not been created. Autometa does not fall back to the groups written under `modules.groups`: a project that asks for discovery and gets none would run with no groups, and every `-g` would fail later with a less helpful message.

**Emitted by.** `@autometa/config` (`discoverGroups` in `packages/config/src/discover.ts`), raised by `Config.resolve()`. The CLI, the Vitest plugin, the Jest transformer and the Playwright loader all pass the config's folder; the third message below is for code that calls `Config.resolve()` itself.

**Message.**

```text
AM1025: modules.discover names "src/groups", which does not exist (looked for /work/cafe/src/groups). It is relative to the config's folder. Create it, correct the name, or write the groups out under modules.groups.
AM1025: modules.discover names "src/groups", which is not a folder. Name the folder that holds one folder per group.
AM1025: modules.discover is "src/groups", which is read relative to the config's folder, but this resolve was not given one. Pass `baseDir` (the folder that holds the config) to Config.resolve(), or write the groups out under modules.groups.
```

**Triggered by.** A `discover` that names nothing:

```ts title="autometa.config.ts"
modules: { discover: "src/group" },   // AM1025: the folder is src/groups
```

**Fix.** Correct the folder name, or create the folder. When your own code resolves the config, pass the folder that holds it:

```ts
config.resolve({ baseDir: dirname(configPath) });
```

### `AM1026` {#am1026}

**Status:** emitted. **Severity:** error. **Exit code:** 2 (`exitCode` on the error, a `DiagnosticError`), under every command that loads the config.

**Meaning.** A key of `modules.titles` names no group or module the config declares. Titles are keyed by id: a group by its name (`"pos-orders"`), a module by its group and path (`"pos-orders/receipts"`). A key that matches nothing is most often a typo, or a group that was renamed or moved, so the run stops rather than silently showing the wrong name. The groups a `modules.discover` folder holds count as declared, so a discovered group can be titled.

**Emitted by.** `@autometa/config` (`applyTitles` in `packages/config/src/config.ts`), raised by `Config.resolve()` after the folders are read. Every command that loads the config reports it, as it reports [AM1025](#am1025).

**Message.**

```text
AM1026: modules.titles names "pos-ordres", which is neither a group nor a module the config declares. Did you mean "pos-orders"? Titles are keyed by group ("pos-orders") or by group and module path ("pos-orders/receipts").
```

**Triggered by.** A title keyed by a name that is not declared:

```ts title="autometa.config.ts"
modules: { discover: "src/groups", titles: { "pos-ordres": "POS Orders" } },   // AM1026: the group is pos-orders
```

**Fix.** Correct the key to the id the message suggests, or declare the group or module. A title written on the entry itself, with `title`, needs no key here.

### `AM1027` {#am1027}

**Status:** emitted. **Severity:** warning. **Exit code:** `autometa verify` exits `0`, or `4` under `--strict`. The [preflight](./cli.md#the-preflight) of `autometa run` prints it and the run goes on, unless `--strict`, which stops the run with `4`.

**Meaning.** An entry of `test.serial` matches no feature file of the project. `test.serial` lists the files that run last and alone when a run has [workers](./cli.md#workers) (see [Serial files](./cli.md#serial-files)): each entry is a path or a glob, relative to the project root, that names a file or a folder (an entry may start with `../` to name a feature file outside the project root). An entry that names nothing takes no file out of the parallel run, which is what a misspelt folder looks like from the outside: the suite that needed to run alone runs beside the others, and fails now and then. The check looks at every feature file of the project, whatever the run selects, and does not depend on the number of workers, so a typo is found with `--workers 1` too.

**Emitted by.** `@autometa/cli` (`serialFindings` in `packages/cli/src/runtime/workers/serial.ts`, called by `autometa verify` and by the preflight of `autometa run`). The finding names the config file.

**Message.**

```text
AM1027: The test.serial entry "features/biling" matches no feature file, so it makes no file run alone. An entry is a path or a glob relative to the project root, a file or a folder: check its spelling.  (autometa.config.ts)
```

**Triggered by.**

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["steps/*.steps.ts"] },
    test: { workers: 4, serial: ["features/biling"] }, // the folder is features/billing
  },
});
```

```bash
pnpm exec autometa verify; echo $?             # AM1027 ..., then 0
pnpm exec autometa verify --strict; echo $?    # AM1027 ..., then 4
```

**Fix.** Correct the entry, or remove it. A folder is written without a glob (`features/billing`), a file with its extension, and a glob as `fast-glob` reads it (`features/**/till-*.feature`).

### `AM1028` {#am1028}

**Status:** emitted. **Severity:** warning. **Exit code:** `autometa verify` and `autometa steps` exit `0`, or `4` under `--strict`. The [preflight](./cli.md#the-preflight) of `autometa run` prints it and the run goes on, unless `--strict`, which stops the run with `4`.

**Meaning.** A feature, a rule, a scenario, an outline or an Examples block of a selected feature carries a tag that starts with `@perf:` but is not one [performance mode](./cli.md#autometa-perf) reads. It reads two: `@perf`, which puts a scenario in a load, and `@perf:weight=<number>`, which also weights it. Any other `@perf:` tag (`@perf:load`, `@perf:wieght=3`) still puts the scenario in a load and does nothing more, which is seldom what was meant. When the tag looks like a misspelling of one it reads, the message says which. The warning is given once for each place a tag is written (a tag on a feature is not repeated for the scenarios under it). Tags are case-sensitive, so `@Perf` and `@performance` are other tags and are not checked. `@perf` and a well-formed weight never warn, under any command. [Reserved tags](./cli.md#reserved-tags) lists every tag Autometa gives a meaning.

**Emitted by.** `planProject` in `@autometa/project`, from the tags the feature parser found (`reservedTags` on each feature of the model), read with `readPerfTag`, the grammar `autometa perf` uses. Reported by [`autometa verify`](../../how-to/checking/verify-your-project.md), [`autometa steps`](./cli.md#autometa-steps) and the preflight of `autometa run`, with the file and the line of the element the tag is on.

**Message.**

```text
AM1028: The @perf:wieght=3 tag on Scenario "A flat white is ordered" is not a tag performance mode reads: it reads @perf and @perf:weight=<number>, so this tag does nothing.
    Did you mean @perf:weight=3?  (features/orders.feature:4)
AM1028: The @perf:load tag on Scenario "A flat white is ordered" is not a tag performance mode reads: it reads @perf and @perf:weight=<number>, so this tag does nothing.
    Rename or remove the tag.  (features/orders.feature:4)
```

**Triggered by.**

```gherkin title="features/orders.feature"
Feature: Orders

  @perf:wieght=3
  Scenario: A flat white is ordered
    Given a till
```

**Fix.** Write the tag performance mode reads (`@perf:weight=3`, or `@perf`), or rename a tag that is not about a load (`@load-test`, `@slow`), and rename it in any `--tags` expression or `test.tagFilter` that mentions it.

### `AM1029` {#am1029}

**Status:** emitted. **Severity:** error. **Exit code:** 2 (`exitCode` on the error, a `DiagnosticError`), under every command that loads the config.

**Meaning.** An entry of [`test.serial`](./configuration.md) names no path: it is empty, blank, or only slashes. An entry is a path or a glob relative to the project root, so an entry with nothing in it cannot name a file, and `"/"` is the root of the disk and not of the project. The project root itself is `"."` (or `"./"`).

**Emitted by.** `@autometa/config` (`Config.resolve()`, which every command, the Vitest plugin, the Jest transformer and the Playwright loader call). The run's own code that reads `test.serial` (`matchSerialEntries` in `@autometa/cli`) raises the same error for an entry that reaches it another way.

**Message.**

```text
AM1029: test.serial[1] is " ", which names no path. An entry is a path or a glob relative to the project root, a file or a folder: write "." for the whole project, or remove the entry.
```

**Triggered by.**

```ts title="autometa.config.ts"
test: { workers: 4, serial: ["features/billing", " "] },   // AM1029: the second entry is blank
```

**Fix.** Remove the entry, or name what it should: `"features/till"` for a folder, `"features/till/count.feature"` for a file, `"."` (or `"./"`) to run every feature file alone.

### `AM1101` {#am1101}

**Status:** emitted. **Severity:** warning in the preflight until 1.0, error elsewhere. **Exit code:** none for a warning (4 under `--strict`).

**Meaning.** A project file opened a network connection or started a server while Autometa was importing it to learn which steps it defines. Importing a step, support or event file must only register things: Autometa loads them before any service is touched, often on every save in an editor, and a load must be able to finish on its own. The call is stopped, so nothing was reached, and the file's steps are unknown: the preflight does not report a step as undefined under a file it could not finish loading. The run itself is not changed, and imports the file as it always has.

**Emitted by.** `@autometa/project` (`importIntrospected` in `packages/project/src/introspect.ts`). The call is caught on `net.Socket.prototype.connect` and `net.Server.prototype.listen`, which `fetch`, `http` and database drivers go through.

**Message.**

```text
AM1101  A project file opened a connection or started a server while Autometa was loading it (1)
  Build clients in a hook or a step, which run for a scenario, and start servers in a hook.
    steps/db.steps.ts:3  127.0.0.1:5432
```

**Triggered by.**

```ts
// steps/db.steps.ts
import { Pool } from "pg";
export const pool = new Pool({ host: "127.0.0.1" });   // connects at import
await pool.query("select 1");
```

**Fix.** Build the client lazily: in a hook (`BeforeFeature`) or the step that needs it. See [The preflight](./cli.md#the-preflight).

### `AM1102` {#am1102}

**Status:** emitted. **Severity:** warning in the preflight until 1.0, error elsewhere. **Exit code:** none for a warning (4 under `--strict`).

**Meaning.** A project file read an environment variable while Autometa was importing it. No profile is chosen yet when an editor or `autometa steps` loads the project, and the value would be frozen into the loaded module for the whole process. Only a read made by a project file is reported: a dependency that reads env when it is imported (`debug` does) is not, and the config file is exempt, because choosing a profile reads env. Unlike a blocked connection, an env read is let through in the preflight (it has no side effect to prevent), so the file's steps are still checked.

**Emitted by.** `@autometa/project` (`importIntrospected`, through a proxy on `process.env` for the length of the load).

**Message.**

```text
AM1102  A project file read an environment variable while Autometa was loading it (1)
  Read the variable in a hook or a step, where the profile is chosen.
    steps/auth.steps.ts:4  BACK_OFFICE_URL
```

**Triggered by.**

```ts
// steps/auth.steps.ts
const baseUrl = process.env.BACK_OFFICE_URL;   // read at import
```

**Fix.** Move the read into a hook or a step: `const baseUrl = () => process.env.BACK_OFFICE_URL;` and call it from the step.

### `AM1103` {#am1103}

**Status:** emitted. **Severity:** warning in the preflight until 1.0, error elsewhere. **Exit code:** none for a warning (4 under `--strict`).

**Meaning.** A project file started a process (`spawn`, `exec`, `execFile`, `fork` or their synchronous forms) while Autometa was importing it. The call is stopped; the file's steps are unknown, as for [AM1101](#am1101).

**Emitted by.** `@autometa/project` (`importIntrospected`, on `child_process`).

**Message.**

```text
AM1103  A project file started a process while Autometa was loading it (1)
  Start the process in a hook.
    steps/server.steps.ts:2  node
```

**Triggered by.**

```ts
// steps/server.steps.ts
import { spawn } from "node:child_process";
spawn("node", ["server.js"]);   // starts at import
```

**Fix.** Start it in a `BeforeFeature` hook and stop it in `AfterFeature`.

### `AM1104` {#am1104}

**Status:** emitted. **Severity:** warning in the preflight until 1.0, error elsewhere. **Exit code:** none for a warning (4 under `--strict`).

**Meaning.** A project file wrote, created, renamed or deleted a file while Autometa was importing it. Writes under the OS temp folder, under any `node_modules/.cache` folder and under the CLI's cache folder are allowed. The call is stopped.

**Emitted by.** `@autometa/project` (`importIntrospected`, on the `fs` and `fs.promises` write functions).

**Message.**

```text
AM1104  A project file wrote a file while Autometa was loading it (1)
  Write in a hook or a step. Writes under the cache folder and the temp folder are allowed.
    steps/report.steps.ts:2  reports/started.txt
```

**Triggered by.**

```ts
// steps/report.steps.ts
import { writeFileSync } from "node:fs";
writeFileSync("reports/started.txt", new Date().toISOString());
```

**Fix.** Write in a hook or a step.

### `AM1105` {#am1105}

**Status:** emitted. **Severity:** warning in the preflight until 1.0, error elsewhere. **Exit code:** none for a warning (4 under `--strict`).

**Meaning.** A project file left a timer, listener or socket running once it had been imported, so the loading process could not exit on its own. The resources are named by type (`Timeout`, `TCPSocketWrap`). A handle that was closed again before the import settled, or that was `unref`'d, is not reported.

**Emitted by.** `@autometa/project` (`importIntrospected`, with an async hook that records the timers and handles each import creates; Node 17.3 and later).

The loader reports it for the file that left it, and clears the timer or closes the handle once every file of the load has been imported (a later file may be awaiting it, such as a support file's `ready` promise), so the loading process can exit and the copy of the module the runner imports later is not shadowed by a running one.

A timer or handle that a dependency under `node_modules` starts while it is imported (its own `ready` promise, say) is reported against the file that pulled the dependency in, as a warning, but is left running. A load keeps `node_modules` modules cached, so the dependency cannot start it again, and clearing it would leave the next load in the process waiting on a promise that never settles. Only a resource whose innermost creating file is a project file is cleared.

**Message.**

```text
AM1105  A project file left a timer, listener or socket running after it loaded (1)
  Start it in a hook (BeforeFeature, say) and close it in the matching After hook, so the loading process can exit on its own.
    steps/poll.steps.ts  Timeout
```

**Triggered by.**

```ts
// steps/poll.steps.ts
setInterval(() => refreshToken(), 60_000);   // still running when the import settles
```

**Fix.** Start it in a `BeforeFeature` hook and clear it in `AfterFeature`, or `unref()` it.

### `AM1108` {#am1108}

**Status:** emitted. **Severity:** error. **Exit code:** 3.

**Meaning.** A project file called an Autometa API that needs a running scenario (reading a fixture, building a client, running a hook) while Autometa was only importing the project. Unlike the detectors ([AM1101](#am1101) to [AM1105](#am1105)), which are warnings in the preflight until 1.0, this is an error everywhere from the start: the call went through an Autometa API, so there is no doubt about it. The API calls `guardIntrospection(operation, hint)` from `@autometa/project/runtime`, which throws this error only while a project is being introspected and does nothing otherwise.

**Emitted by.** `@autometa/project` (`guardIntrospection` in `packages/project/src/introspect-guard.ts`; the loader records it), through [`autometa steps`](./cli.md#autometa-steps) and the preflight. One Autometa API calls the guard so far: the HTTP client of `@autometa/http` refuses to send a request while a project is being imported (`packages/http/src/introspection.ts`, which reads the same flag because that package cannot depend on `@autometa/project`). The env module and the fixtures that will call it are not built yet.

**Message.**

```text
AM1108  An Autometa API that needs a running scenario was called while Autometa was loading the project (1)
  Call it from a hook or a step.
    steps/auth.steps.ts:6  Building the http fixture
```

**Triggered by.** A step file that calls, at its top level, an API that uses `guardIntrospection`, such as sending an HTTP request:

```ts title="src/steps/seed.steps.ts"
import { HTTP } from "@autometa/autometa";

void HTTP.create().url("https://api.example.test").get();   // AM1108: Sending an HTTP GET request ...
```

**Fix.** Call it from a hook or a step.

### `AM1109` {#am1109}

**Status:** emitted. **Severity:** error (a warning for a file no selected feature can see). **Exit code:** 3.

**Meaning.** A step, support or event file threw, or failed to compile, while it was being imported, and what it threw is not a diagnostic. A file that throws a diagnostic (an error with its own `AM` code, such as [AM2502](#am2502) or [AM4501](#am4501)) is reported under that code and text instead: see [a diagnostic thrown while a file loads](#a-diagnostic-thrown-while-a-file-loads). Three places raise AM1109. [`autometa steps`](./cli.md#autometa-steps) imports every file the project lists, reports each one that threw (the file and what it threw) and exits `3`. The [preflight](./cli.md#the-preflight) of `autometa run` imports every file the project lists and reports each one that threw, after going through all of them, before any service starts; it stops the run with exit code 3. A file that no selected feature can see (`stepScoping: scoped`, a group the run does not use) cannot affect the run, so it is reported as a warning there. The standalone runtime raises it too, when it imports the files a feature's node can see: all the files are bundled first, so a file that fails to compile names every file in the bundle (the first five, relative to the project root), while one that throws names that file alone. A native runner (Vitest, Jest, Playwright) loads the files itself, after the preflight.

**Emitted by.** `@autometa/project` (`importIntrospected`, the preflight) and `@autometa/cli` (`packages/cli/src/runtime/step-load-error.ts`, `StepLoadError`, the standalone runtime).

**Message.** From the preflight:

```text
Preflight: 1 error.

Errors (1)
  AM1109  A project file threw while Autometa was loading it (1)
    Fix the error the stack shows.
      steps/broken.steps.ts  Error: the ledger is offline
        at /repo/steps/broken.steps.ts:1:7

The run did not start (exit code 3).
```

From the standalone runtime:

```text
AM1109 error: A step or support file failed to load while loading "src/broken-steps/throws.ts": support file failed to load
Error: support file failed to load
    at Object.<anonymous> (/repo/src/broken-steps/throws.ts:2:7)
See https://bendat.github.io/autometa/docs/reference/error-codes#am1109
```

**Triggered by.**

```bash
pnpm exec autometa run     # a step file throws at import time
echo $?   # 3
```

**Before and after.** AM1109 used to be the headline for every file that threw, with the real code buried in its detail. A mapping with a mistyped key throws [AM4501](#am4501) when it loads. Before, `autometa verify`, `steps`, the preflight and the standalone runtime reported the file under AM1109 ("a project file threw") and showed AM4501 only inside the stack. Now the finding is the diagnostic:

```text
Before:
AM1109  A project file threw while Autometa was loading it (1)
  Fix the error the stack shows.
    steps/orders.steps.ts  Error: AM4501: steps/orders.steps.ts:3: 'I place an order': unknown key "suceeds" ...
      at ...

After:
AM4501 error: steps/orders.steps.ts:3: 'I place an order': unknown key "suceeds" ...  (steps/orders.steps.ts:3)
```

A script that counts AM1109 now sees only the files that threw something that is not a diagnostic, or did not compile.

**Fix.** Fix the error the stack shows. A module name only the runner can map (a Vite alias, tsconfig `paths`, a Jest `moduleNameMapper` entry) is [AM1110](#am1110), a warning, not AM1109. A relative import of a file that does not exist stays AM1109; the detail says that Autometa imports step files with jiti, not through the runner. Step and support files must not do work at import time that can fail: no connections, no env reads that throw, no missing imports. `--no-preflight` skips the preflight for one minor release.

### `AM1110` {#am1110}

**Status:** emitted. **Severity:** warning. **Exit code:** none, and not even `4` under `--strict`.

**Meaning.** A step, support or event file could not be imported by the loader introspection mode uses (the preflight's), for a reason that is the loader's and not the project's: it cannot resolve a bare module name that a Vite or Vitest `alias`, a tsconfig `paths` entry or a Jest `moduleNameMapper` entry would map; it loaded a package's CommonJS entry where the runner loads the ES module one (`vitest` itself refuses to be required; `ERR_REQUIRE_ESM`, `ERR_PACKAGE_PATH_NOT_EXPORTED`); or the file used a global that only the runner defines (`jest`, `vi`, `expect`, `describe`); or the file is part of an import cycle that only the runner's load order survives. Autometa's loader (jiti) runs every `import` of a file before the file's own code, while ts-jest runs them where they are written, so a binding that the runner has set by then is still `undefined` here and calling it throws `(0 , _suite.After) is not a function`. The runner may load the file without trouble, so this does not stop a run. The file is treated as one that did not finish loading: the steps it may define are listed under **Not checked** and are not reported as undefined.

For example, this layout works in Jest and is AM1110 in the preflight, because `suite.ts` imports `./steps/common` at the end and `steps/common.ts` imports the hooks back from it:

```ts
// src/suite.ts
export const root = defineSuite();
export const { Given, After } = root;
import "./steps/common";

// src/steps/common.ts
import { After } from "../suite";
After(({ log }) => log("done")); // After is not set yet when jiti runs this
```

The rule is simple: a `TypeError` of the form `(0 , _module.name) is not a function`, raised while another file of the project (not in `node_modules`) is still loading further down the stack, is AM1110. It costs precision: the preflight does not check whether the export really exists, so a genuinely missing export inside an import cycle is reported as a warning (not blocked, not even under `--strict`) and then fails in the run itself. The same call with nothing else of the project loading (a misspelled export in a file that nothing imports in a cycle) stays AM1109. To get the file checked, move the `import "./steps/common"` out of `suite.ts` into the config's `roots.steps` list.

A relative import that does not exist (`./steps/helpres`), and any other error, are not this: they stay [AM1109](#am1109) errors.

**Emitted by.** `@autometa/project` (`importIntrospected`).

**Message.**

```text
AM1110  Autometa's loader could not import a project file the test runner may be able to (1)
  No change is needed if the runner loads the file. The steps this file defines were not checked; `--no-preflight` skips the check.
    steps/stock.steps.ts  Could not resolve '@/support/warehouse'. A Vite or Vitest alias, a tsconfig path or a Jest moduleNameMapper entry may map it; Autometa's loader reads none of them, so it could not check this file. The runner loads it, and reports the error itself if it cannot.
```

**Triggered by.**

```ts
// steps/stock.steps.ts, with `resolve.alias: { "@": "./src" }` in vitest.config.ts
import { warehouse } from "@/support/warehouse";
```

**Fix.** Nothing, if the runner loads the file. If the module really does not exist, the runner reports that itself. Resolving the alias for the loader (and so checking the file) is not supported yet.

### `AM1111` {#am1111}

**Status:** emitted. **Severity:** error. **Exit code:** 3 when a project file throws it while it loads; none otherwise.

**Meaning.** `projectRoot()` or `fromProject()` was called before Autometa had recorded the project's folder, so there is no folder to answer with. Autometa records the folder of `autometa.config.*` just before it imports a project's step files, on every host (the standalone runtime, Vitest, Jest and Playwright), so a call from a step file, a support file, a hook or a step always has it. A call made from a script that Autometa did not start, or from a test that runs on its own, is outside a run: nothing has recorded a folder. A host's global setup and its own config file run before the host has loaded the project, so whether a folder is recorded there depends on the host, and a call from them should not rely on it. The error does not guess a folder, because `process.cwd()` is wherever the command was typed.

**Emitted by.** `@autometa/project` (`projectRoot` and `fromProject` in `packages/project/src/project-root.ts`), through `@autometa/autometa` and `@autometa/project/runtime`.

**Message.**

```text
AM1111: fromProject() needs the project's folder, which Autometa records when a run starts, and it was called before that. Call it from a step, a hook or a file the project loads, during a run, and not from a script or a module that runs on its own.
```

The name in the first words is the function that was called: `projectRoot()` or `fromProject()`.

**Triggered by.** A call from a script that runs on its own, here one started with `node`:

```ts title="scripts/seed-menu.ts"
import { fromProject } from "@autometa/autometa";

fromProject("data/menu.json"); // AM1111: no run has recorded the project's folder
```

**Fix.** Call it from a step, a hook, or a file listed under `roots` in the config, all of which load during a run. Where a file runs before the run, as a script or a host's global setup does, pass the folder in yourself (`import.meta.dirname` in an ES module, `__dirname` in CommonJS). [Read a file from the project's folder](../../how-to/project/read-a-project-file.md) shows both.

### `AM1201` {#am1201}

**Status:** emitted. **Severity:** error. **Exit code:** `2` from `autometa run` and `autometa list`.

**Meaning.** A group named with `-g` is not declared in `modules.groups`.

**Emitted by.** `@autometa/project` (`packages/project/src/pure/select.ts:114`), through `resolveProject` and `selectNodes`. `autometa run` prints `AM1201` and exits `2`; [`autometa list`](./cli.md#autometa-list) prints `AM1201` to `AM1203` and exits `2`, and all of them are visible to code that calls the [project API](../../concepts/for-tool-authors/project-api.md).

**Message.**

```text
Unknown group "billing" in -g. Available groups: back-office, public-api.
```

When the value names a module (`group/module`, `group:module` or the module's name alone), the message says which `-m` was meant:

```text
Unknown group "back-office/refunds" in -g. Available groups: back-office, public-api. "back-office/refunds" is a module, not a group: use -m back-office/refunds.
```

**Triggered by.**

```ts
// `input` is the ProjectInput built from your config, features and step files.
const model = resolveProject(input, { groups: ["billing"] });
model.diagnostics; // [{ code: "AM1201", severity: "error", ... }]
```

**Fix.** Use a group declared in `modules.groups`, or declare the group. For a module, use `-m`.

### `AM1202` {#am1202}

**Status:** emitted. **Severity:** error. **Exit code:** none from `autometa run` yet; `2` from `autometa list`.

**Meaning.** A module named with `-m` matches no declared module (inside the selected groups).

**Emitted by.** `@autometa/project` (`packages/project/src/pure/select.ts:171`).

**Message.**

```text
Unknown module "orders" in -m. Available modules: back-office/users, back-office/roles.
```

**Triggered by.**

```ts
resolveProject(input, { modules: ["orders"] });
```

**Fix.** Use `<group>/<module>` or `<group>:<module>`, or an unambiguous suffix of a declared module.

### `AM1203` {#am1203}

**Status:** emitted. **Severity:** error. **Exit code:** none from `autometa run` yet; `2` from `autometa list`.

**Meaning.** A module suffix given with `-m` matches more than one declared module.

**Emitted by.** `@autometa/project` (`packages/project/src/pure/select.ts:142`).

**Message.**

```text
Module filter "users" is ambiguous. Candidates: back-office/users, public-api/users. Use "<group>/<module>" or "<group>:<module>" to disambiguate.
```

**Triggered by.**

```ts
resolveProject(input, { modules: ["users"] }); // two groups declare "users"
```

**Fix.** Qualify the module: `-m back-office/users` or `-m back-office:users`.

### `AM1204` {#am1204}

**Status:** emitted. **Severity:** warning. **Exit code:** 0.

**Meaning.** A path given explicitly lies entirely outside the selected groups and modules, so it selects no features.

**Emitted by.** `@autometa/project` (`packages/project/src/pure/resolve.ts:302`).

**Message.**

```text
The path "features/public" is entirely outside the selected groups and modules, so it selects no features.
```

**Triggered by.**

```ts
resolveProject(input, { groups: ["back-office"], paths: ["features/public"] });
```

**Fix.** Drop the path, or widen the group or module selection to include it.

### `AM1205` {#am1205}

**Status:** emitted. **Severity:** warning. **Exit code:** 0.

**Meaning.** A selection (groups, modules, paths or tags) was given and matches no scenarios. A glob that matches no feature file also lands here: a glob is a pattern, so it is not checked as a path. A literal path that does not exist is [AM1207](#am1207) instead.

**Emitted by.** `@autometa/project` (`packages/project/src/pure/resolve.ts:316`).

**Message.**

```text
The selection matches no scenarios.
```

**Triggered by.**

```ts
resolveProject(input, { tags: "@does-not-exist" });
```

**Fix.** Check the tag expression, group, module and path spelling against what the project declares.

### `AM1206` {#am1206}

**Status:** emitted. **Severity:** error. **Exit code:** 2 from the CLI.

**Meaning.** A tag expression does not parse. The expression comes from `--tags`, the `AUTOMETA_TAGS` or `CUCUMBER_FILTER_TAGS` environment variable, `test.tagFilter` or `test.exclude` in the config (checked first when the config loads, where the parser's message names the key's place in the config, so an expression that does not parse seldom reaches a run from there), or a hook's `tags` option. The message quotes the expression and names where it came from. The parser's own error is kept as the `cause`. Some malformed expressions (`"@a and"`, `"not"`) give the parser's bare `empty stack`; the message adds a hint that an operator is missing an operand.

**Emitted by.** `@autometa/project` (`packages/project/src/pure/tags.ts`, for the selection) and `@autometa/executor` (`packages/executor/src/tag-filter.ts`, for the filter that decides which scenarios run). Both throw `TagExpressionError` from `packages/project/src/pure/tag-expression-error.ts`. The CLI checks the expression before it starts any runner, so the Vitest plugin, the Jest transformer and the Playwright loader never see one it has rejected. Run directly (`vitest run` with `AUTOMETA_TAGS` set), they fail with the same message through the executor.

**Message.**

```text
AM1206 error: Invalid tag expression "@a @b" (from --tags): Expected operator. Join tags with and, or and not, and balance the brackets, for example "@smoke and not @slow".
AM1206 error: Invalid tag expression "(@a or @b" (from AUTOMETA_TAGS): Unmatched (. Join tags with and, or and not, and balance the brackets, for example "@smoke and not @slow".
AM1206 error: Invalid tag expression "@a and" (from test.tagFilter in the config): empty stack. An operator (and, or, not) is missing an operand; remove a dangling operator or add the tag it needs. Join tags with and, or and not, and balance the brackets, for example "@smoke and not @slow".
AM1206 error: Invalid tag expression "(@wip" (from test.exclude in the config): Unmatched (. Join tags with and, or and not, and balance the brackets, for example "@smoke and not @slow".
```

**Triggered by.**

```bash
pnpm exec autometa run --tags "@a and"
echo $?   # 2
```

**Fix.** Join tags with `and`, `or` and `not`, and balance the brackets: `"@smoke and not @slow"`. Quote the expression so your shell passes it as one argument. The message says which of `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, `test.tagFilter` or `test.exclude` to edit.

### `AM1207` {#am1207}

**Status:** emitted. **Severity:** error. **Exit code:** 2 from `autometa run`, `autometa steps` and `autometa verify`.

**Meaning.** A feature path given on the command line does not exist. Paths are relative to the folder the command runs from. A glob is not checked this way: a glob that matches no file keeps [AM1205](#am1205) (or [AM1019](#am1019) under the Playwright runner).

**Emitted by.** `@autometa/cli` (`packages/cli/src/utils/project-manifest.ts`, `missingFeaturePaths`), as a `ProjectError` from `@autometa/project` under `autometa run` and `autometa steps`, and as an error of the `parse` stage under `autometa verify`. It is checked before the config loads, so every runner gets the same answer: the standalone runtime, Vitest, Jest and Playwright. The three commands answer the same way. One error names every missing path. Under `--json`, `steps` and `verify` print it in `diagnostics`; `run` prints it on standard error.

**Message.**

```text
AM1207 error: Feature path "features/nope.feature" does not exist. Check the spelling; paths are relative to the folder you run from.
```

**Triggered by.**

```bash
pnpm exec autometa run --standalone features/nope.feature
echo $?   # 2
```

**Fix.** Check the spelling, and the folder the command runs from: a path is relative to it, not to the config file. Give a feature file or folder that exists, or a glob, for example `features/**/*.feature`. Before this code, the same typo printed [AM1205](#am1205) as a warning and exited `1`, so it read as a failed test.

## AM2xxx: discovery, steps and plan-time checks

### `AM2101` {#am2101}

**Status:** emitted. **Severity:** error. **Exit code:** `autometa steps` and `autometa verify` exit `4`, with or without `--strict`.

**Meaning.** A step in a scenario has no step definition that matches it, on the node its feature runs on or anywhere else in the project (an undefined step).

**Emitted by.** `planProject` in `@autometa/project`, and reported by [`autometa steps`](./cli.md#autometa-steps) (`packages/project/src/pure/plan.ts`). It is returned in the plan's `diagnostics`. It is also raised at run time, on every host (the standalone runtime, Vitest, Jest and Playwright), by the plan builder in `@autometa/test-builder`: the step fails when its scenario reaches it, and the error is a `DiagnosticError` whose message starts with the code.

**Message.**

```text
AM2101 error: No step definition matches "When the admin approves the refund" (src/groups/back-office/refunds/refund.feature:7), which runs on "back-office/refunds".
```

At run time the step fails with this text instead, naming the scenario and, only when a definition is a near match, that definition:

```text
AM2101: No step definition matched:

'When the admin approves the refund'

in scenario 'Approve a refund' for feature 'Refunds'.

Some close matches were found:
  Close matches with the same step type:
  - When the admin approves a {word}
```

A definition that only shares the keyword with the step is not a close match and is not offered: it would point at an unrelated step. If a definition exists but out of scope, the run reports [AM2103](#am2103) instead.

**Triggered by.** A `When` line that nothing defines. For an outline step, the text is the one an example row gives (`When they order a large coffee`).

```gherkin
When the admin approves the refund
```

**Fix.** Add the step definition, or fix the wording of the step. If a definition exists but on another node, the code is [AM2103](#am2103) or [AM2104](#am2104) instead.

### `AM2102` {#am2102}

**Status:** emitted. **Severity:** error. **Exit code:** `autometa steps` and `autometa verify` exit `4`, with or without `--strict`.

**Meaning.** A step matches two or more step definitions on the same node (an ambiguous step). A definition on a more specific node (a module over its group, a group over the root) wins over a broader one on purpose and is not ambiguous; the tie is between definitions of equal rank. A run takes the first one registered, so the scenario still runs. A definition registered with `And` or `But` is not a tie for a `Given`, `When` or `Then` step, which only a definition of that same keyword can run.

**Emitted by.** `planProject` in `@autometa/project`, and reported by [`autometa steps`](./cli.md#autometa-steps). Returned in the plan's `diagnostics`.

**Message.**

```text
AM2102 error: "Given a tied step" (features/ties.feature:4) matches 2 definitions on the same node, and a run takes the first:
  - Given "a tied step" on the root (steps/ties.steps.ts:3)
  - Given "a tied {word}" on the root (steps/ties.steps.ts:4)
```

**Triggered by.** Two definitions whose patterns both match one step, for example `"a tied step"` and `"a tied {word}"`.

**Fix.** Make the patterns distinct, or move one of the definitions to a more specific node so that it overrides the other on purpose. If the two definitions are the same expression, [AM2107](#am2107) names them.

### `AM2103` {#am2103}

**Status:** emitted. **Severity:** error. **Exit code:** `autometa steps` and `autometa verify` exit `4`, with or without `--strict`.

**Meaning.** A step has no definition the feature's node can see, but one exists on a node it cannot (with `stepScoping: scoped`). A feature sees the steps of its own node and the nodes above it: a module sees its group's and the root's, a group sees the root's, and no node sees a sibling's.

**Emitted by.** `planProject` in `@autometa/project`, and reported by [`autometa steps`](./cli.md#autometa-steps). Returned in the plan's `diagnostics`. It is also raised at run time, on every host, as a `DiagnosticError`: the plan records its finding for the step in the manifest's bindings, and the step fails with it when its scenario reaches it. A run that has no manifest (a runner started on its own, with no `autometa run` before it) cannot see definitions its feature does not, and reports the step as [AM2101](#am2101).

**Message.**

```text
AM2103 error: "And a shopper adds 2 items" (src/groups/back-office/refunds/refund.feature:8) is defined, but not where a feature on "back-office/refunds" can see it:
  - Given "a shopper adds {int} items" on "shop/cart" (src/groups/shop/cart/cart.steps.ts:3)
Move the definition up to a node this feature's node is under, or put the feature under the node that defines it.
```

The run-time error is the same text. It starts with the code, as every error of its kind does, where the plan's finding starts with `AM2103 error:`:

```text
AM2103: "And a shopper adds 2 items" (src/groups/back-office/refunds/refund.feature:8) is defined, but not where a feature on "back-office/refunds" can see it:
  - Given "a shopper adds {int} items" on "shop/cart" (src/groups/shop/cart/cart.steps.ts:3)
Move the definition up to a node this feature's node is under, or put the feature under the node that defines it.
```

**Triggered by.** A feature in the `back-office` group using a step defined in the `shop` group, or a root feature using any group's step.

**Fix.** Move the definition up to a node that both features are under (the root, or their group), or move the feature under the node that defines the step. [How Autometa decides what runs](../../concepts/how-autometa-decides-what-runs.md) states the visibility rule.

### `AM2104` {#am2104}

**Status:** emitted. **Severity:** error. **Exit code:** `autometa steps` and `autometa verify` exit `4`, with or without `--strict`.

**Meaning.** The same as [AM2103](#am2103), where every matching definition is in a sibling module under the same parent as the feature's module (a group, or a module at any depth). The fix is to move the step up, which the message says.

**Emitted by.** `planProject` in `@autometa/project`, and reported by [`autometa steps`](./cli.md#autometa-steps). Returned in the plan's `diagnostics`. A run raises it for the step too, as it does [AM2103](#am2103).

**Message.**

```text
AM2104 error: "And an invoice is due" (src/groups/back-office/refunds/refund.feature:6) is defined, but not where a feature on "back-office/refunds" can see it:
  - Given "an invoice is due" on "back-office/invoices" (src/groups/back-office/invoices/invoice.steps.ts:3)
Move the definition up to the shared parent or the root, or export it from there.
```

**Triggered by.** A feature in module `refunds` using a step defined in module `invoices` of the same group.

**Fix.** Move the definition to the shared parent's folder (the group's, or the module's above both), or the root's, so both modules see it.

### `AM2105` {#am2105}

**Status:** retired. **Severity:** warning (when it was emitted).

**Meaning.** A step file sat in one group's folder, but its steps were registered on the steps environment of another group, or of the root, so a feature in the group's folder did not find them. Only the rc builder could raise it, and the rc builder is deleted. **Retired:** in a suite tree a step belongs to the node it was registered on, whichever folder its file is in, so there is no environment for a file to be registered on by mistake. Nothing replaces the code. A step a feature cannot see is [AM2101](#am2101), and a step file that no selected feature can see is a warning from the preflight.

**Emitted by.** Nothing. `planProject` in `@autometa/project` used to return it in the plan's `diagnostics`.

**Message.**

```text
AM2105 warning: Given "the shopper pays" on "shop" (src/groups/shop/shop.steps.ts:3) sits in the folder of "shop", but it is registered on the steps environment for "back-office". Features on "shop" run in that group's own environment and do not find it.
```

**Triggered by.** Nothing in a current release. It needed a project written with the rc builder.

**Fix.** Move the project to the suite tree ([Migrate to v1](../../migrating/from-autometa-v0.md)), and register the step on the node the file's folder belongs to: import `Given` from that node.

### `AM2106` {#am2106}

**Status:** emitted. **Severity:** warning. **Exit code:** `autometa steps` exits `0`, or `4` under `--strict`.

**Meaning.** A Cucumber expression does not compile: unbalanced parentheses, an alternation with an empty side, or a `{parameterType}` the runner does not define. A run does not fail on it: it compares the expression as plain text, so only a step that reads exactly like the expression matches, and every other step that was meant for it is undefined. A parameter type is only reported when the plan is given the live table, because without it a plan cannot tell a misspelt type from one your runner defines.

**Emitted by.** `planProject` in `@autometa/project`, and reported by [`autometa steps`](./cli.md#autometa-steps). Returned in the plan's `diagnostics`.

**Message.**

```text
AM2106 warning: The Cucumber expression "the {drnk} is hot" does not compile (Undefined parameter type 'drnk'. Please register a ParameterType for 'drnk' (column 5)), so a run compares it as plain text: only a step that reads exactly "the {drnk} is hot" matches it.
```

**Triggered by.**

```ts
Given("the {drnk} is hot", () => {});   // meant {drink}
```

**Fix.** Correct the expression, or register the parameter type with the runner.

### `AM2107` {#am2107}

**Status:** emitted. **Severity:** warning. **Exit code:** `autometa steps` exits `0`, or `4` under `--strict`.

**Meaning.** Two step definitions on one node have the same keyword and expression. A RegExp's flags are part of its expression, so `/^the menu$/` and `/^the menu$/i` are not twins. A step that matches is ambiguous ([AM2102](#am2102)); a run takes the one registered first. A step of a step pack counts as a step of the node the pack is attached to, so a pack's step and a step the node wrote itself (or one of another pack on the same node) are twins, and the message says which one came from the pack.

**Emitted by.** `planProject` in `@autometa/project`, and reported by [`autometa steps`](./cli.md#autometa-steps). Returned in the plan's `diagnostics`, once for each set of twins, whether or not a scenario uses them.

**Message.**

```text
AM2107 warning: Given "a tied step" is defined 2 times on the root: steps/a.steps.ts:3, steps/b.steps.ts:3. A step that matches is ambiguous, and a run takes the first.
```

**Triggered by.** The same `Given("a tied step", ...)` in two files under the same node, or twice in one file; or a node that has a pack in `use` and writes a step with the pack's text (`AM2107 warning: Given "an order for {word}" is defined 2 times on shop: groups/shop/steps.ts:3, packs/order-steps.ts:4 (from the step pack order-steps). ...`).

**Fix.** Delete one, or give one a more specific node. A node below the pack's node may write a step with the pack's text: the nearer one wins, as with any inherited step.

### `AM2108` {#am2108}

**Status:** emitted. **Severity:** error, or warning. **Exit code:** `1` under `autometa run` (the feature fails and the run goes on; `4` under `--strict`, which stops before anything runs), `2` for `autometa steps` and `autometa verify`, which run nothing. `0` for a warning.

**Meaning.** A feature cannot be placed on the node (group or module) its directory or `@scope` tag names. An error when a directory-scoped feature implies a group or module that `modules.groups` does not declare, while `hoistedFeatures.strict` is on (the default), or when a `@scope` tag names an undeclared group. A warning when a `@scope` tag names an undeclared module whose group or an ancestor module is declared; the feature runs on that ancestor. An error fails that one feature, whichever runner runs it: the standalone runtime, Vitest, Jest and Playwright alike, and the other features run (as for [AM2112](#am2112)). The [preflight](./cli.md#the-preflight) of `autometa run` prints it and does not stop the run.

**Emitted by.** `@autometa/project` (`packages/project/src/pure/nodes.ts:342` for directories, `packages/project/src/pure/resolve.ts:109`, `:123` and `:137` for `@scope` tags), and thrown as a `ProjectError` by `featureEntry` in `@autometa/project/runtime` for the feature that cannot be placed. Under `autometa run --standalone --format messages` the feature is also written to `run.ndjson` as a failed `BEFORE_TEST_RUN` hook with an `application/vnd.autometa.feature-failure+json` attachment (`code` `AM2108`, the feature's `uri` and the `node` it wanted) ([where it appears](./messages.md#a-feature-that-fails-before-its-scenarios-run)).

**Message.**

```text
AM2108 error: Feature "src/features/ghost/get-ghost.feature" is under "src/features" and implies group "ghost", but "ghost" is not declared in config.modules.groups.
```

**Triggered by.**

```text
src/features/ghost/get-ghost.feature     # config declares no group named "ghost"
```

What `autometa run --standalone` prints for a project like that (`examples/cli-tags-dry-run/configs/scope-undeclared-group`, where `features/refunds.feature` carries `@scope(returns)` and the config declares no `returns` group; the other feature runs. The preflight block is shown; the run's own report below it repeats the message under the feature's name):

```text
Preflight: 1 error.

Errors (1)
  AM2108: Feature "features/refunds.feature" is placed on "returns" by its @scope tag, but group "returns" is not declared in config.modules.groups. The run fails this feature; the plan reads it as a root feature.

The run continues, and a feature that cannot be placed fails while the other features run, as under any runner. `--strict` stops the run instead.
Feature: Opening hours
  ✓ Scenario: The shop shows today's opening hours (6 ms)
✗ features/refunds.feature
  ProjectError: AM2108 error: Feature "features/refunds.feature" is placed on "returns" by its @scope tag, but group "returns" is not declared in config.modules.groups.
Environment: default | Total: 2 | Passed: 1 | Failed: 1 | Duration: 42 ms
```

The exit code is `1`. Before this release the run stopped before any scenario with exit code `2` and ran nothing. `--strict` prints the same report and stops with exit code `4`:

```text
--strict: the run did not start (exit code 4).
```

**Fix.** Declare the group or module in `modules.groups`, or move the feature. See [How Autometa decides what runs](../../concepts/how-autometa-decides-what-runs.md#a-feature-that-cannot-be-placed).

### `AM2109` {#am2109}

**Status:** emitted. **Severity:** info. **Exit code:** `autometa steps` exits `0`, also under `--strict`.

**Meaning.** A step definition that no scenario of the project uses. The plan reports the definitions on the selected nodes (so `-g` and `-m` choose which definitions are reported) and counts every scenario of the project as a use, selected or not, so narrowing the selection never makes another group's step look unused. A definition that a step matches only out of scope ([AM2103](#am2103)) or ambiguously ([AM2102](#am2102)) counts as referred to, not unused.

**Emitted by.** `planProject` in `@autometa/project`, and reported by [`autometa steps`](./cli.md#autometa-steps). Returned in the plan's `diagnostics` (and in `plan.unused`).

**Message.**

```text
AM2109 info: Given "the audit log is empty" on "back-office" (src/groups/back-office/audit.steps.ts:3) is not used by any scenario.
```

**Triggered by.** A `Given("the audit log is empty", ...)` that no feature step matches.

**Fix.** Delete the definition, or use it. A shared library of steps may keep unused definitions on purpose; there is no per-definition opt-out yet. The steps of a step pack are never reported: a pack ships its whole vocabulary, and a project uses part of it.

### `AM2110` {#am2110}

**Status:** emitted. **Severity:** error. **Exit code:** `4` (`autometa verify`).

**Meaning.** A step matches its expression, but the parameter type that converts one of its arguments throws, or returns a promise that rejects, for the text the feature gives it. A run would fail the step before calling its handler. `autometa verify` finds it in the `bind` stage by converting the arguments with the registry the step's own runner registered, for every example row of an outline (on a suite tree, the registry of the feature's own node). On a builder project, a conversion that reads the scenario's world cannot be judged without a scenario: it is left for the run and counted in the stage's `notes`, not reported as AM2110. A suite tree's transformer never has the world, so one that reads it is reported.

**Emitted by.** `@autometa/cli` (`autometa verify`, `packages/cli/src/verify/bind.ts`).

**Message.**

```text
AM2110: "blursday" is not a delivery day
```

The message is the transform's own first line; the JSON diagnostic also carries the step and the definition's file and line.

**Triggered by.** A `weekday` parameter type whose transform throws for anything that is not a delivery day, and a feature that says `When the courier delivers on blursday`. The [guide](../../how-to/checking/verify-your-project.md#parameter-types-and-bind) has the whole project.

**Fix.** Correct the value in the feature, or widen what the parameter type accepts. If the pattern should have refused the text, tighten the pattern: then the step is undefined ([AM2101](#am2101)) instead, which `resolve` reports first.

### `AM2111` {#am2111}

**Status:** emitted. **Severity:** error. **Exit code:** `2` (`autometa verify`).

**Meaning.** A feature file does not parse as Gherkin. `autometa verify` lists every such file in the `parse` stage, one finding for each error the parser reports, with its line and column, and leaves the file out of the later stages. The other features are still resolved and bound under `--all-stages`.

**Emitted by.** `@autometa/cli` (`autometa verify`, `packages/cli/src/verify/stages.ts`), from the list `loadProject` returns with `parseErrors: "collect"`.

**Message.**

```text
AM2111: The feature file does not parse: expected: #EOF, #TableRow, #DocStringSeparator, #StepLine, #TagLine, #ExamplesLine, #ScenarioLine, #RuleLine, #Comment, #Empty, got 'Scenrio: a typo'
```

**Triggered by.** A misspelt keyword, or a scenario before the `Feature:` line.

```gherkin title="features/broken.feature"
Feature: Broken

  Scenario: Fine
    Given a thing
  Scenrio: a typo
```

**Fix.** Correct the line the finding names.

### `AM2112` {#am2112}

**Status:** retired. **Severity:** error (when it was emitted).

**Meaning.** A feature's imported files registered no steps environment for the feature's group, so the feature failed. It was written for the rc builder, where each group had to export its own environment, and the rc builder is deleted. **Retired**, with two codes in its place:

- A group or module that `modules.groups` names, but that the suite tree gives no node, is an empty node. A selected feature on it runs on the nearest ancestor that has a node, with that node's steps and hooks, and the plan warns with [AM2532](#am2532). A feature on such a group no longer fails. A module that only `modules.discover` declares, with no `node.*` file in its folder, is not warned about.
- A project whose files made no suite tree at all (no `defineSuite()` ran, and nothing in the process can build an environment) stops the feature with [AM2506](#am2506) in Vitest, Jest and Playwright. The standalone runtime (`autometa run --standalone`) runs such a project on an empty tree instead, so each step is reported as undefined ([AM2101](#am2101)).

**Emitted by.** Nothing. `featureEntry` in `@autometa/project/runtime` used to throw it as a `NoStepsEnvironmentError`, and the standalone runtime wrote it into the Messages stream as a `feature-failure` attachment.

**Message.**

```text
AM2112: Autometa could not find a steps environment for this feature (node "api"). Groups with an environment: none. If you are using per-group environments, ensure each group exports a steps environment ("stepsEnvironment" or default export) under the configured step roots.
```

**Triggered by.** Nothing in a current release.

**Fix.** For a group that should have its own steps or hooks, declare its node: `root.group("api")` in a node file that `roots.steps` lists (see [AM2532](#am2532)). For a project with no tree, call `defineSuite()` from `@autometa/autometa` in a file under `roots.steps` (see [AM2506](#am2506)).

### `AM2113` {#am2113}

**Status:** emitted. **Severity:** warning. **Exit code:** `autometa verify` and `autometa steps` exit `0`, or `4` under `--strict`. The [preflight](./cli.md#the-preflight) of `autometa run` prints it and the run goes on, unless `--strict`, which stops the run with `4`.

**Meaning.** A block of a selected feature file holds nothing to run. A scenario, or a row of an outline, with no steps of its own is skipped and its Background is not run for it ([A scenario with no steps](../../guide/authoring.md#a-scenario-with-no-steps)). A Scenario Outline with no example rows runs nothing. A `Rule:` with no scenarios and a Background with no steps have nothing to run either. A feature file with no scenarios at all is the runner's to judge: Vitest and Jest fail a test file that has no tests. The warning names each block with its file and line, so a draft is not mistaken for a checked behaviour. Only the features the selection keeps are reported, and a feature loaded without its text is not.

**Emitted by.** `planProject` in `@autometa/project`, from the blocks the feature parser found (`emptyBlocks` on each feature of the model). Reported by [`autometa verify`](../../how-to/checking/verify-your-project.md), [`autometa steps`](./cli.md#autometa-steps) and the preflight of `autometa run`, and returned in the plan's `diagnostics` with the file and line of the block.

**Message.** The text depends on the block. The one for each kind, with the file and line of the block (the line is the one the finding carries, and `verify` prints it after the message):

```text
AM2113 warning: Background has no steps. (features/coffee.feature:3)
AM2113 warning: Scenario "Refund a coffee" has no steps, so it is skipped. (features/coffee.feature:9)
AM2113 warning: Scenario Outline "Sizes" has no example rows, so it runs nothing. (features/coffee.feature:11)
```

The other texts are `Scenario Outline "<name>" has no steps, so its examples are skipped.` (an outline with no steps of its own), `Rule "<name>" has no scenarios.`, and `Feature "<name>" has no scenarios. Vitest and Jest fail a test file that has no tests.`

**Triggered by.** A feature file like this one, where each block is written as a title and its body is still to come:

```gherkin title="features/coffee.feature"
Feature: Coffee

  Background:

  Scenario: A customer orders a coffee
    Given a barista is on shift
    When a customer orders a coffee

  Scenario: Refund a coffee

  Scenario Outline: Sizes
    Given a barista is on shift
    Examples:
      | size |
```

Here `Refund a coffee` has no steps, `Sizes` has no example rows, and the Background is empty. `verify` prints three `AM2113` warnings and exits `0`; `verify --strict` exits `4`.

**Fix.** Write the steps, or remove the block. A scenario kept as a reminder may stay: the warning stops only `--strict`, and the run skips the scenario with the reason `no-steps` ([the events](./events.md#a-scenario-with-no-steps)).

### `AM2114` {#am2114}

**Status:** emitted. **Severity:** warning. **Exit code:** `autometa verify` exits `0`, or `4` under `--strict`. The [preflight](./cli.md#the-preflight) of `autometa run` prints it and the run goes on, unless `--strict`, which stops the run with `4`.

**Meaning.** Two scenarios of one feature cannot be told apart: they are in the same `Rule:` (or both in none), they have the same name, and neither carries an `@id:` tag. For outlines, it takes a row with the same cells in both; rows that differ are told apart by their cells, and the rows of one outline are not compared with each other. A [report's history](./report.md#how-a-scenario-is-told-from-one-run-to-the-next) can tell such scenarios apart only by their order, so moving one swaps their histories, and a [quarantine](./quarantine.md) entry cannot name one of them. Two scenarios with the same name in different Rules are told apart by the rule and are not reported. Only the features the selection keeps are reported.

**Emitted by.** `resolveProject` in `@autometa/project`, in the model's `diagnostics`, with the file and the line of the second scenario. Reported by [`autometa verify`](../../how-to/checking/verify-your-project.md) and the preflight of `autometa run`.

**Message.**

```text
AM2114 warning: 2 scenarios named "Pay by card" under Rule "Vouchers" cannot be told apart (features/pay.feature:4, features/pay.feature:8). Their history in a report follows their order in the file, and a quarantine entry cannot name one of them.
Tag one of them @id:<value>, with a value no other scenario has, or rename it.
```

**Triggered by.** A feature file like this one:

```gherkin title="features/pay.feature"
Feature: Pay

  Rule: Vouchers
    Scenario: Pay by card
      Given a voucher worth 5

    # A second "Pay by card" in the same Rule.
    Scenario: Pay by card
      Given a voucher worth 50
```

**Fix.** Give the second scenario a name that says how it differs (`Pay by card with a large voucher`), or tag one of them:

```gherkin
    @id:pay-large-voucher
    Scenario: Pay by card
      Given a voucher worth 50
```

### `AM2115` {#am2115}

**Status:** emitted. **Severity:** error. **Exit code:** `autometa verify` exits `4`. The [preflight](./cli.md#the-preflight) of `autometa run` prints it and the run goes on, unless `--strict`, which stops the run with `4`.

**Meaning.** One `@id:<value>` is on two or more scenarios or outlines of the project. An id stands for one scenario: a [report's history](./report.md#how-a-scenario-is-told-from-one-run-to-the-next) keys a scenario by it, so these share a history, and a [quarantine](./quarantine.md) entry that names it holds nothing ([AM7004](#am7004)). The whole project is checked, whatever `-g`, `-m`, `--tags` or a path selected. A tag on a `Feature:` or a `Rule:` is on every scenario under it, so it is a duplicate as soon as there are two. The rows and Examples blocks of one outline are one outline, and may repeat its id. A feature file that does not parse is not read.

It is an error, not a warning like [AM2114](#am2114), because an id is written only to say which scenario is which, so two uses are a mistake. The run goes on, as it does for AM7004: the scenarios themselves run correctly.

**Emitted by.** `planProject` in `@autometa/project`, from the `duplicateIds` of the model, at the second scenario that carries the id. Reported by [`autometa verify`](../../how-to/checking/verify-your-project.md) and the preflight of `autometa run`.

**Message.** It names every scenario that carries the id:

```text
AM2115: @id:checkout-17 is on 2 scenarios (features/checkout/pay.feature:4, features/checkout/refund.feature:9). An id names one scenario: these share a history in a report, and a quarantine entry cannot name one of them.
Give each its own value. An @id: tag on a Feature or a Rule is on every scenario under it, so write it on the scenario.
```

**Triggered by.** A scenario copied with its tag:

```gherkin title="features/checkout/refund.feature"
Feature: Refunds

  @id:checkout-17
  Scenario: Refund a card payment
    Given a paid order
```

when another scenario of the project is tagged `@id:checkout-17`.

**Fix.** Give the copy its own id, or remove the tag from it.

### `AM2201` {#am2201}

**Status:** planned. **Severity:** warning.

**Meaning.** Scaffolding left behind: a generated step or placeholder that was never filled in.

**Emitted by.** Not emitted yet.

**Message.** Not assigned.

**Triggered by.** A generated step definition body that still throws "not implemented".

**Fix.** Implement the step, or delete the scaffold.

## AM23xx: step data (tables and doc strings)

Step data: the table or doc string a step declares with `tableOf` or `docStringOf` in its options. A step that declares none has none, and a feature that gives it one fails it. These errors are raised when the step runs, before its handler (and before anything is converted); `AM2301` and `AM2303` to `AM2312` come from `@autometa/gherkin`, `AM2302` and the doc-string case of `AM2309` from `@autometa/suite-tree`. `AM2301`, `AM2302` and `AM2309` are also raised at plan time, from `autometa verify` and the plan: the plan binds each feature step to its definition and checks the table and doc string the feature step has against the definition's options, with the same code and message, at the feature file's line. So are `AM2303`, `AM2304` and `AM2312`, which need only the table's header: the plan matches the header the feature writes (its first row, or its first column for a step that transposes) to the columns the definition declares. A table whose header holds an outline's `<placeholder>` is left to the run, because its text is known per example row. The other codes read cells and run converters, so they are raised when the step starts. `AM2313` is the exception: it is not about a feature's data but about a definition (`tableOf`, `defineTableType`, `docStringOf`, `defineDocStringType` written wrongly), so it is thrown when the definition is evaluated, at load, and stops the run before any step. The [data tables reference](../api/data-tables.md#error-codes) describes how each declaration works. Reading is cancelled with a `StepDataCancelledError` when the step has already ended (a timeout, say); that error is not a failure of the data, has no code and is never reported.

### `AM2301` {#am2301}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM2301`). **Exit code:** 1 (the step fails).

**Meaning.** The step declares a table (not optional), and the feature step has none.

**Emitted by.** `@autometa/gherkin` (code in `packages/gherkin/src/step-data/errors.ts:8`; raised at `packages/gherkin/src/step-data/resolve-table.ts:94`), when the step runs, before its handler.

**Message.**

```text
AM2301: The step declares a table, but this step has none. Put the table under the step in the feature file, or make it optional: tableOf(...).optional()
```

**Triggered by.**

```ts
When("I place these orders", { table: tableOf({ drink: "string" }) }, handler);
```

```gherkin
When I place these orders   # no table under the step
```

**Plan time.** `autometa verify` reports it in the `resolve` stage, at the feature step's line, when the step binds to a definition that declares a table that is not `.optional()` and the feature gives none. The message names the feature step and the definition's file and line. A run without `verify` fails the step with the same code when it starts.

**Fix.** Put the table under the step, or declare it optional with `.optional()`.

### `AM2302` {#am2302}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM2302`). **Exit code:** 1 (the step fails).

**Meaning.** The feature step has a table, and the step definition declares none. A step that declares no table has none: `table` on its world is not a table (its type is a message that says what to add), so the step would be reading a table it never asked for.

**Emitted by.** `@autometa/suite-tree` (`undeclaredStepData` in `packages/suite-tree/src/step-data.ts`; the code is `STEP_DATA_ERROR_CODES.tableNotDeclared` in `@autometa/gherkin`), when the step starts: after its hooks, before its handler and before any table is read. A step that gets both a table and a doc string it does not declare fails with one error that names both.

**Plan time.** `autometa verify` and the plan report it too, before anything runs: the `resolve` stage binds each step to its definition and checks the feature step's table against that definition's own options (a step on a node outside the feature's chain, under `stepScoping: global`, is checked against its own). The finding is an error at the feature step's file and line, and it fails `verify` (exit 4). The message adds the feature step's line and the definition's file and line. The run's preflight prints it and goes on, as for an undefined step, and the scenario fails with the same code when the step starts.

**Message.**

```text
AM2302: Given("I place these orders") has a table in the feature, but its definition declares none. Declare it in the step's options, { table: tableOf() }, or remove the table from the feature.
```

**Triggered by.**

```ts
Given("I place these orders", ({ app }) => { /* ... */ });   // declares no table
```

```gherkin
Given I place these orders
  | drink      | shots |
  | Flat White | 2     |
```

**Fix.** Declare the table in the step's options, `{ table: tableOf() }` (or `tableOf({ drink: "string", shots: "int" })` to type its columns), or remove the table from the feature.

### `AM2303` {#am2303}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM2303`). **Exit code:** 1 (the step fails).

**Meaning.** A column the step declares has no matching header in the table. Headers match a key as written or in camelCase (`Reports To` reads as `reportsTo`).

**Emitted by.** `@autometa/gherkin` (code in `packages/gherkin/src/step-data/errors.ts:10`; raised at `packages/gherkin/src/step-data/resolve-table.ts:258`), when the step runs, before its handler. `autometa verify` and the plan raise it earlier, with the same code and message, at the feature file's line, when the table's header shows it (a column the step declares has no header); the rest of the table is not read.

**Message.**

```text
AM2303: Column 'shots' is missing: the step declares 'drink', 'size', 'shots', and the table has 'drink', 'size', 'shot'. Did you mean 'shots' for 'shot'?
```

**Triggered by.**

```ts
{ table: tableOf({ drink: "string", size: "word", shots: "int" }) }
```

```gherkin
| drink | size | shot |
```

**Fix.** Add or rename the header (the message suggests the likely one), or declare the column optional: `{ type: "int", optional: true }`. Several problems in one table are combined into one error, one line each.

### `AM2304` {#am2304}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM2304`). **Exit code:** 1 (the step fails).

**Meaning.** A header matches no column the step declares, and `extraColumns` is `"error"` (the default). With `extraColumns: "ignore"` the column is skipped, and with a cell type (`extraColumns: "json"`) it is read with that type, so neither raises this.

**Emitted by.** `@autometa/gherkin` (code in `packages/gherkin/src/step-data/errors.ts:12`; raised at `packages/gherkin/src/step-data/resolve-table.ts:275`), when the step runs, before its handler. `autometa verify` and the plan raise it earlier, with the same code and message, at the feature file's line, when the table's header shows it (a header no declared column reads); the rest of the table is not read.

**Message.**

```text
AM2304: Column 'shot' is not one of the columns the step declares ('drink', 'size', 'shots'). Did you mean 'shots'? Declare it, or allow extra columns: tableOf(columns, { extraColumns: "ignore" }).
```

**Triggered by.**

```gherkin
| drink | size | shots | shot |
```

**Fix.** Remove or rename the header, declare the column, or allow extra columns on purpose with `tableOf({ ... }, { extraColumns: "ignore" })`, or read them with a type for a [table whose columns are not known in advance](../api/data-tables.md#open-tables-extracolumns-with-a-cell-type): `tableOf({ ... }, { extraColumns: "json" })`.

### `AM2305` {#am2305}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM2305`). **Exit code:** 1 (the step fails).

**Meaning.** A cell does not match its column's parameter type (the whole cell has to match the pattern), or the column's type is not known to the runner.

**Emitted by.** `@autometa/gherkin` (code in `packages/gherkin/src/step-data/errors.ts:14`; raised at `packages/gherkin/src/step-data/resolve-table.ts:359` (unknown type) and `:391` (cell does not match)), when the step runs, before its handler.

**Message.**

```text
AM2305: Cell 'XL' in column 'size' (row 1) does not match {drinkSize}; a cell is matched as a whole.
AM2305: Unknown parameter type {drinkSiz} in column 'size': register it with the runner's parameter types.
```

**Triggered by.**

```ts
// drinkSize: { pattern: /S|M|L/ }
{ table: tableOf({ size: "drinkSize" }) }
```

```gherkin
| size |
| XL   |
```

**Fix.** Fix the cell, widen the parameter type's pattern, or register the type (and fix a misspelt type name in the declaration).

### `AM2306` {#am2306}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM2306`). **Exit code:** 1 (the step fails).

**Meaning.** A required typed cell is empty. `int` cannot be empty, and an error is better than `NaN`.

**Emitted by.** `@autometa/gherkin` (code in `packages/gherkin/src/step-data/errors.ts:16`; raised at `packages/gherkin/src/step-data/resolve-table.ts:382`), when the step runs, before its handler.

**Message.**

```text
AM2306: Cell '' in column 'shots' (row 2) is empty, and the column is required. Fill it in, or declare the column optional: shots: { type: "int", optional: true }
```

**Triggered by.**

```gherkin
| drink | shots |
| latte |       |
```

**Fix.** Fill the cell, or declare the column optional. An empty `string` or `word` cell is `""`, not an error.

### `AM2307` {#am2307}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM2307`). **Exit code:** 1 (the step fails).

**Meaning.** A column schema, or the row schema (`tableOf.schema`), rejects a value. The message names the row and the schema's issues.

**Emitted by.** `@autometa/gherkin` (code in `packages/gherkin/src/step-data/errors.ts:18`; raised at `packages/gherkin/src/step-data/resolve-table.ts:347` (column) and `:491` (row)), when the step runs, before its handler.

**Message.**

```text
AM2307: Cell '12' in column 'age' (row 1) does not match its schema: <the schema's issues>
AM2307: Row 2 does not match the row schema: <the schema's issues>
```

**Triggered by.**

```ts
{ table: tableOf.schema(z.object({ age: z.coerce.number().min(18) })) }
```

```gherkin
| age |
| 12  |
```

**Fix.** Correct the data named in the message, or relax the schema.

### `AM2308` {#am2308}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM2308`). **Exit code:** 1 (the step fails).

**Meaning.** A table or doc-string schema validates asynchronously. Schemas must validate synchronously.

**Emitted by.** `@autometa/gherkin` (code in `packages/gherkin/src/step-data/errors.ts:20`; raised at `packages/gherkin/src/step-data/resolve-table.ts:340`, `:485`, and `packages/gherkin/src/step-data/doc-string.ts:319`), when the step runs, before its handler.

**Message.**

```text
AM2308: The row schema is asynchronous; table schemas must validate synchronously.
```

**Triggered by.**

```ts
{ table: tableOf.schema(asyncSchema) }   // validate() returns a promise
```

**Fix.** Use a schema whose `~standard.validate` returns a result, not a promise. Do asynchronous checks in the step.

### `AM2309` {#am2309}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM2309`). **Exit code:** 1 (the step fails).

**Meaning.** The doc string and the step definition disagree, in either direction. The step declares a doc string (not optional), and the feature step has none; or the feature step has a doc string, and the step declares none.

**Emitted by.** `@autometa/gherkin` for the missing doc string (code in `packages/gherkin/src/step-data/errors.ts`; raised in `packages/gherkin/src/step-data/doc-string.ts`), and `@autometa/suite-tree` for the undeclared one (`undeclaredStepData` in `packages/suite-tree/src/step-data.ts`), when the step runs, before its handler. The undeclared case is checked when the step starts, so it comes before anything is converted. Both cases are also found at plan time: `autometa verify` reports them in the `resolve` stage, at the feature step's line, naming the definition, and exits 4. A run without `verify` fails the step with the same code when it starts.

**Message.** The declared doc string is missing:

```text
AM2309: The step declares a doc string, but this step has none. Put the doc string under the step in the feature file, or make it optional: docStringOf(...).optional()
```

The step declares none:

```text
AM2309: When("I post this note") has a doc string in the feature, but its definition declares none. Declare it in the step's options, { docString: docStringOf() }, or remove the doc string from the feature.
```

**Triggered by.**

```ts
When("I post this note", { docString: docStringOf() }, handler);
```

```gherkin
When I post this note   # no """ block
```

and, the other way,

```ts
When("I post this note", handler);   // declares no doc string
```

```gherkin
When I post this note
  """
  Two oat milk, one decaf.
  """
```

**Fix.** Add the doc string under the step, declare it `.optional()`, or, for the second case, declare it in the step's options with `{ docString: docStringOf() }` or remove it from the feature.

### `AM2310` {#am2310}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM2310`). **Exit code:** 1 (the step fails).

**Meaning.** The doc string's content type (the text after the opening `"""`) differs from the one the step declares.

**Emitted by.** `@autometa/gherkin` (code in `packages/gherkin/src/step-data/errors.ts:24`; raised at `packages/gherkin/src/step-data/doc-string.ts:287`), when the step runs, before its handler.

**Message.**

```text
AM2310: The step's doc string is "xml", but the step expects "json".
```

**Triggered by.**

```ts
{ docString: docStringOf.json() }
```

````gherkin
When I post this payload
  """xml
  <a/>
  """
````

**Fix.** Use the declared content type in the feature, or change the declaration.

### `AM2311` {#am2311}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM2311`). **Exit code:** 1 (the step fails).

**Meaning.** The doc string is not valid JSON, or fails its schema.

**Emitted by.** `@autometa/gherkin` (code in `packages/gherkin/src/step-data/errors.ts:26`; raised at `packages/gherkin/src/step-data/doc-string.ts:307` (not JSON) and `:325` (schema)), when the step runs, before its handler.

**Message.**

```text
AM2311: The step's doc string is not valid JSON: Unexpected token } in JSON at position 12
```

**Triggered by.**

```ts
{ docString: docStringOf.json() }
```

````gherkin
"""json
{ "id": 1, }
"""
````

**Fix.** Fix the JSON, or the data the schema rejects (the message names the issues).

### `AM2312` {#am2312}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM2312`). **Exit code:** 1 (the step fails).

**Meaning.** Two headers read as the same key (for example `first name` and `firstName`). When the step reads its unnamed columns with a type (`extraColumns: "json"`), it is also two unnamed headers that are the same text (`| total | total |`), or an unnamed header that is the key of a column the step names by another header.

**Emitted by.** `@autometa/gherkin` (code in `packages/gherkin/src/step-data/errors.ts:28`; raised at `packages/gherkin/src/step-data/resolve-table.ts:240` and `:465`), when the step runs, before its handler. `autometa verify` and the plan raise it earlier, with the same code and message, at the feature file's line, when the table's header shows it (two headers read as one column); the rest of the table is not read.

**Message.**

```text
AM2312: Two headers read as the same key ('first name', 'firstName'); rename one, or map them with the headers option.
```

**Triggered by.**

```gherkin
| first name | firstName |
```

**Fix.** Rename one header, or map them with the `headers` option.

### `AM2313` {#am2313}

**Status:** emitted. **Severity:** error (a `StepDataDefinitionError`, a `DiagnosticError` and not a `TypeError`; `error.code` is `AM2313`). **Exit code:** `3` when it is thrown while a project file loads, and then it is reported under this code, not [AM1109](#am1109): see [a diagnostic thrown while a file loads](#a-diagnostic-thrown-while-a-file-loads).

**Meaning.** A table or doc-string definition is not valid: a key the call does not take (`tableOf`'s and `tableOf.schema`'s options, a `defineTableType` or `defineDocStringType` definition; the message names the nearest key and the keys the call takes), a type with no name, a `defineTableType` that does not give exactly one of `entry` (with `columns`), `row` or `table`, a `defineDocStringType` that does not give exactly one of `transformer` or `schema`, a column that is not a parameter-type name, a parameter type, a Standard Schema or `{ type, header?, optional? }`, an `extraColumns` that is neither `"error"`, `"ignore"` nor a cell type (a parameter-type name, a parameter type or a Standard Schema; `tableOf` and `defineTableType` take the same), or a schema that is not a Standard Schema. It is refused where the definition is written, before any step runs. A step whose `table` or `docString` option is not a spec at all is the suite tree's [AM2502](#am2502).

**Emitted by.** `@autometa/gherkin` (`StepDataDefinitionError`, code `STEP_DATA_DEFINITION_ERROR_CODE`, `packages/gherkin/src/step-data/errors.ts`; raised in `table-spec.ts`, `doc-string.ts` and `suggest.ts` in the same folder).

**Message.**

```text
AM2313: tableOf(columns, options): unknown option 'extraColumn' (did you mean 'extraColumns'?). The only option is 'extraColumns'.
```

```text
AM2313: defineDocStringType('receipt') needs exactly one of transformer or schema.
```

**Triggered by.**

```ts
import { defineDocStringType, tableOf } from "@autometa/autometa/gherkin";

const drinks = tableOf({ drink: "string" }, { extraColumn: "ignore" });   // AM2313
const receipt = defineDocStringType({ name: "receipt" });                 // AM2313
```

**Fix.** Spell the key as the message suggests (`extraColumns`), or give the definition what it lacks. The keys each call takes are in the [data tables reference](../api/data-tables.md#unknown-keys).

## AM24xx: tags and modes

### `AM2402` {#am2402}

**Status:** emitted. **Severity:** warning. **Exit code:** `autometa verify` and `autometa steps` exit `0`, or `4` under `--strict`. The [preflight](./cli.md#the-preflight) of `autometa run` prints it and the run goes on, unless `--strict`, which stops the run with `4`. It replaces `AUTOMETA_DEPRECATED_TAG_FAILING` and `AUTOMETA_DEPRECATED_TAG_FAILS`, and until 1.0 it was a Node `DeprecationWarning` from the executor.

**Meaning.** A feature, a rule, a scenario or an Examples block of a selected feature carries the tag `@failing` or `@fails`. Before 1.0 the two tags reported a failing scenario as passed, which hid a real regression behind a green run. Since 1.0 they are plain tags and do nothing: a scenario that carries one runs and reports what it does, and the failing mode is gone. A known failure belongs in the [quarantine file](./quarantine.md), with a reason, an owner and a date. The warning is given once for each place a tag is written (a tag on a feature is not repeated for the scenarios under it), and its text shows the entry to write.

**Emitted by.** `planProject` in `@autometa/project`, from the tags the feature parser found (`modeTags` on each feature of the model). Reported by [`autometa verify`](../../how-to/checking/verify-your-project.md), [`autometa steps`](./cli.md#autometa-steps) and the preflight of `autometa run`, with the file and the line of the element the tag is on.

**Message.** The first line says what the tag does; the rest says what to write. For a scenario:

```text
AM2402 warning: The @failing tag on Scenario "Checkout" does nothing since 1.0. The scenario runs and reports what it does, and a failure is reported as a failure. (features/cart.feature:4)
    Remove the tag. To carry a known failure, quarantine the scenario in autometa.quarantine.json with a reason and an owner. Add this entry:
    {"feature":"features/cart.feature","scenario":"Checkout","reason":"why it fails","owner":"who fixes it","since":"YYYY-MM-DD"}
```

For a feature or a rule the text asks for an entry for each scenario of it, and for an Examples block an entry for the outline with `example` naming the columns of the rows that fail.

**Triggered by.**

```gherkin title="features/cart.feature"
Feature: Cart

  @failing
  Scenario: Checkout
    Given a full cart
```

**Fix.** Remove the tag. If the scenario fails and someone is fixing it, add the entry the warning shows to `autometa.quarantine.json` (fill in `reason`, `owner` and `since`). If it should not run at all, tag it `@skip`, or give it an ordinary tag and leave it out with `--tags "not @known-failure"` or `test.tagFilter`, or end an unfinished scenario with `skip(reason)` from the world (see [authoring](../../guide/authoring.md)).

## AM25xx: suite tree

### `AM2502` {#am2502}

**Status:** emitted. **Severity:** error. **Exit code:** `3` when it is thrown while a project file loads (reported under this code, not [AM1109](#am1109): see [a diagnostic thrown while a file loads](#a-diagnostic-thrown-while-a-file-loads)), `1` when it fails a step or hook.

**Meaning.** A node's declaration is not valid: a name that cannot be a part of a node's path, a slot that does not exist, or a `state` entry that was not built with `slot<T>()` or `response<T>(phrase)`, or `state.has(name)` with a name the node has no slot for, or `current()` called where there is no step's world to give: outside a running step or hook, after the step or hook the call belongs to ended, while the running step belongs to a node that is not the node's own or below it, or while a fixture's factory runs (in the factory or in a helper it calls) (hooks are registered with the node's own `Before`, `After` and `BeforeAll` functions, not declared), a value of the wrong kind in a list (a table type where a parameter type belongs), a name registered twice down one branch, an inherited matcher or facet redeclared, a matcher named like a member of every `ensure(...)` chain (`not`, `value`, `tap`, `map`, `each`, `pluck`, `prop`, `rejects`, `resolves`, `then`, and the engine's internals such as `fail` and `state`) or a facet named like a member of `ensure` (`soft`, `all`, `eventually`, `not`, `always`, `world`, `http`: the last is kept for the facet a package fixture brings), a value in `assertions.facets` that `defineFacet` did not make (a plain object), a facet whose factory returns something that is not an object, a matcher whose `check` returns a `message` that is neither text nor a function, a package fixture's `assertions` option that is malformed or clashes with a name already on the chain (see "Also triggered by" below), an `assertions.mode` that is neither `"hard"` nor `"soft"`, or a step or hook registered without the text or handler it needs (the text is a string or a `RegExp`), a RegExp step with the `g` or `y` flag, a step registered with `tags` (steps take no tags), a step, hook or fixture option, or a key of a `defineParameterType` or `defineMatcher` definition, that the call does not take (the message lists the ones it does, and the nearest when the key is a typo), a hook `tags` that is not a string or `order` that is not a finite number, a step option that is not valid (a `table` that did not come from `tableOf` or `defineTableType`, a `docString` that did not come from `docStringOf` or `defineDocStringType`, `transpose` on a step that declares no table, or a table or doc-string type the step names that is not registered on its node or an ancestor: list it in `tableTypes` or `docStringTypes` where the node is declared), or a step pack that is not a pack (a `use` that is not a list of packs, a `defineStepPack` with no name or no register function, a register function that returns a promise (it must be synchronous), a `state` entry that is not a slot, a step registered on a pack after the pack was defined). The types report most of these first; this error is for code that is not type-checked, and for what a type cannot see.

**Emitted by.** `@autometa/suite-tree` (`invalid` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`.

**Message.**

```text
AM2502: parameterTypes: "statusCode" is already registered on this node or an ancestor. Names are unique across the tree.
```

**Triggered by.** A group that registers a parameter type its root already has:

```ts title="src/groups/cafe/node.ts"
import { defineParameterType } from "@autometa/autometa";
import { root, statusCode } from "../../suite";

const again = defineParameterType({ name: statusCode.name, regexp: /\d{3}/, transformer: Number });
export const cafe = root.group("cafe", { parameterTypes: [again] });   // AM2502
```

**Fix.** Use the inherited one, or pick another name. A sibling may register the same name; an ancestor and a descendant may not.

**Also triggered by.** A facet that is a plain object. A facet is made with `defineFacet`, and the message says to wrap it:

```ts title="src/suite.ts"
export const root = defineSuite({
  assertions: { facets: { till: { isClosed: (till: { open: boolean }) => {} } } },   // AM2502
});
```

```text
AM2502: assertions.facets.till is not a facet: a facet is declared with defineFacet(...), and a plain object is not accepted. Wrap it: till: defineFacet((ctx) => ({ ...its methods })), where ctx is { ensure, isNot, world }.
```

**Fix.** `const till = defineFacet(({ ensure }) => ({ isClosed: (till: { open: boolean }) => ensure(till.open).toBe(false) }))`. See [Facets](../../how-to/assertions/assertion-plugins.md#facets-a-namespace-of-assertions).

**Also triggered by.** A package fixture whose `assertions` option is not valid, or that brings a name another already has (a [package fixture that brings assertions](../api/suite-tree-api.md#a-package-fixture-that-brings-assertions)). It is refused where it is declared when the option is malformed, and where the node is created when the names clash:

- `assertions` with no `from` (or an empty one), a `matchers` entry that `defineMatcher` did not make, a `facets` entry that `defineFacet` did not make, a key other than `from`, `matchers` and `facets`, a matcher named like a member of every `ensure(...)` chain, or a facet named like a member of `ensure` itself (`soft`, `all`, `eventually`, `not`, `always`, `world`). `http` is the one reserved facet name a package fixture may bring.
- `assertions` given to `fixture(...)` or `override(...)`. Only a package fixture brings assertions.
- A brought name that the node or an ancestor declares as a different matcher or facet.
- A brought name that another package (a different `from`) brings too, on the same node or on an ancestor.

```ts title="src/suite.ts"
const mine = defineMatcher({ check: (actual: Reply) => ({ pass: actual.status === 200 }) });

export const root = defineSuite({
  assertions: { matchers: { toHaveStatus: mine } },                  // a different matcher under the package's name
  fixtures() {
    return { http: packageFixture(() => new Client(), { assertions: { from: "@acme/client", matchers: clientMatchers } }) };   // AM2502
  },
});
```

```text
AM2502: fixtures on "root": the fixture "http" (from "@acme/client") brings the matcher "toHaveStatus", but the declaration of "root" has it, as a different matcher. A name belongs to one matcher. If it is the package's own, drop it from assertions.matchers there: the fixture brings it.
```

```text
AM2502: fixtures on "root": the fixture "second" (from "@acme/shelf") brings the matcher "toBeEven", but the fixture "first" of "root" (from "@acme/till") has it, brought by another package. One package must bring it, or one must rename it.
```

```text
AM2502: fixture(factory, options): only a package fixture brings assertions. Declare yours in the node's `assertions`: assertions: { matchers, facets }.
```

**Fix.** Drop the declaration from the node's `assertions`: the fixture brings it. Two packages that bring one name cannot share a chain until one of them renames it. A node below one that has a name brought cannot declare it either: that is the inherited-name error above, and the message says which fixture brought it.

**Also triggered by.** An option or a definition key that the call does not take. It was ignored once: `{ timout: 5000 }` ran the step with no limit. It is refused where it is written, for a step's and a hook's options, for the options of `fixture`, `packageFixture` and `override`, and for the keys of a `defineParameterType` or `defineMatcher` definition:

```ts title="src/suite.ts"
const slow = { name: "warm cache", timout: 5000 };
root.Before(slow, warm);   // a compile error in TypeScript, AM2502 at run time
```

```text
AM2502: Before(...) on "root": unknown option "timout" (did you mean "timeout"?). The options are name, tags, order and timeout.
```

```text
AM2502: fixture(factory, options): unknown option "lazy". The only option is scope.
AM2502: defineParameterType("drink"): unknown keys "useForSnippets" and "transform" (did you mean "transformer"?). The keys are name, regexp and transformer.
AM2502: defineMatcher: unknown key "message" (check returns the message, with its verdict). The only key is check.
```

A hook's `tags` that is not a string, and an `order` that is not a finite number, are refused in the same place:

```text
AM2502: Before(...) on "root": order must be a number, not string.
```

**Fix.** `timeout`. The options a call takes are in [the API reference](../api/suite-tree-api.md#hook-options). An unknown slot, key or option that already stopped a node or a step pack now also names the nearest one: `Unknown slot "fixures" in a node's declaration. Did you mean "fixtures"?`

**Also triggered by.** `current()` called while a fixture's factory runs. It is the world of the running step, which can read what the fixture may not, and a factory is handed its own.

```text
AM2502: current() on "cafe" was called while the fixture "report" of "cafe" was being created. current() is the world of the running step or hook, and a factory is neither: the step's world would let the fixture read what its own world refuses (a fixture of a narrower scope, or of its own or a later layer). The factory is handed its world: use that one, and pass it to a helper that needs it.
```

```ts title="src/suite.ts"
fixtures({ layers, fixture }) {
  return layers(
    { order: () => new Order() },                                  // per scenario
    { report: fixture(() => summarise(), { scope: "worker" }) },   // AM2502 on the first read
  );
}
```

```ts title="src/support/summarise.ts"
import { root } from "../suite";

export const summarise = () => root.current().app.order.total();   // the running step's world: refused while the factory runs
```

**Also triggered by.** `current()` of a node, called while a step or hook of another node runs. A step has the world of the node that declares it.

```text
AM2502: current() on "shop" was called while a step or hook of "bar" was running. It is typed as the world of "shop", and the running step has the world of "bar", which is not "shop" or a node below it: what "shop" declares (its fixtures, its overrides, its state) is not in that world. A step or hook has the world of the node that declares it, whichever feature it runs in. Call the current() of that node or of one above it: the root's serves every step.
```

```ts title="src/groups/shop/till.ts"
import { shop } from "./shop";

export const openTill = () => shop.current().app.till.open();
```

```ts title="src/suite.ts"
Given("the till is open", () => openTill());   // AM2502 in a feature of shop too: this step is the root's
```

**Fix.** Declare the step on `shop`, or have the helper take what it needs: `openTill(till)`. A helper for every node's steps imports the root's `current()`.

**Also triggered by.** `current()` called after its step ended.

```text
AM2502: current() on "root" was called after the step or hook of "root" that the call belongs to had ended: by a callback the step left behind (a promise nobody awaited, a timer), or by a listener on something that was opened while it ran. current() is the world of the running step, and from here there is no telling which step that is. Await the work before the step ends, and give a listener what it needs when you register it.
```

```ts title="src/steps/orders.ts"
When("I save the order", () => { saveOrder(); });   // AM2502 later: nobody awaited saveOrder()

const saveOrder = async (): Promise<void> => {
  await db.connect();
  await root.current().app.orders.save();   // the step has ended by now
};
```

**Fix.** `await saveOrder()`. A listener (`server.on("request", ...)`) runs where the thing it listens to was opened, not in your step: hand it what it needs (`const { log } = world`) when you register it.

**Fix.** Use the world the factory is handed, and pass it to the helper: `report: fixture((world) => summarise(world), { scope: "worker" })`. The read of `order` is then checked as any read of the fixture's is ([AM2513](#am2513)).

**Also triggered by.** A class provided as a fixture (`provide(Class)`) that says its `deps` (or its `scope`) twice, in `@injectable({ ... })` and as `static deps` (or `static scope`). The nearest declaration wins when a subclass and its base each say one, but one class says it once.

```text
AM2502: Orders says its deps twice: in @injectable and as static deps. A class says them once, in one place. Keep the decorator's, or `static deps`, and drop the other.
```

**Fix.** Drop one of the two: `@injectable({ deps: [Till] })`, or `static deps = [Till] as const`. See [Compose fixtures from classes](../../how-to/steps-and-data/compose-fixtures-from-classes.md).

**Also triggered by.** An `@inject(dep) accessor #name` (a private accessor) compiled by a compiler that gives no decorator metadata (`context.metadata`): without it a private accessor cannot be found on its class, so it would never be injected.

```text
AM2502: @inject cannot give the private accessor #till its dep: this compiler gave no decorator metadata, and without it a private accessor cannot be found on its class. Compile with TypeScript 5.2 or later or esbuild 0.21 or later, which pass the metadata, or make the accessor public.
```

**Fix.** Compile with TypeScript 5.2 or later or esbuild 0.21 or later, or make the accessor public.

### `AM2503` {#am2503}

**Status:** retired. **Severity:** error (when it was emitted).

**Meaning.** A project's files registered steps through the rc builder (`CucumberRunner.steps()` or `runner.group(...).steps()`) and through a suite tree at once. The rc builder is deleted, so a project cannot mix the two and the code has nothing to report. **Retired:** nothing replaces it. A project is a suite tree project, and a file that still imports `CucumberRunner` fails to import, because `@autometa/runner` no longer exports it.

**Emitted by.** Nothing. `loadProject` in `@autometa/project` used to throw it as a `ProjectError`, with exit code `3`.

**Message.**

```text
AM2503 error: The project's files register steps through the builder (CucumberRunner.steps() or runner.group(...).steps()) and through a suite tree (defineSuite, group, module). Use one: move the steps to the tree, or declare no tree nodes.
```

**Triggered by.** Nothing in a current release.

**Fix.** Move the builder's steps onto nodes of the tree: a step file imports `Given` from its node. [Migrate to v1](../../migrating/from-autometa-v0.md) maps each builder call to its suite-tree form.

### `AM2504` {#am2504}

**Status:** emitted. **Severity:** error. **Exit code:** `2` (a finding about the project, not a failed load).

**Meaning.** The suite tree declares a group or a module that the config does not declare under `modules.groups`, written or [discovered](./configuration.md#discover-groups-and-modules-from-folders). The config places features (a feature file is on the node its folder names) and a static load, which imports no step file, finds the nodes from it alone, so a node that exists only in code could not have features. The steps registered on such a node are left out of the model, so nothing else reports them as defined.

**Emitted by.** `@autometa/project` (`collectTreeDefinitions`, `packages/project/src/tree/collect.ts`), as a diagnostic on the loaded project's model. It carries `node`, the node's id.

**Message.**

```text
AM2504 error: The suite tree declares module "cafe/returns", which the config does not declare under modules.groups. Declare it there, set modules.discover to the folder that holds the groups, or remove it from the tree.
AM2504 error: The suite tree declares group "counter" (its steps are in src/groups/counter), which the config does not declare under modules.groups. Declare it there, set modules.discover to the folder that holds the groups ("src/groups"), or remove it from the tree.
```

The message names the folder of the node's steps when the node registered any, and the folder that holds the groups when the group's folder is named after it. The error stops every run of the project, whatever `-g` selects, because the tree is one tree.

**Triggered by.** A module in the tree that the config has no entry for:

```ts title="src/groups/cafe/node.ts"
import { root } from "../../suite";

export const cafe = root.group("cafe", {});
export const returns = cafe.module("returns", {});   // AM2504 when modules.groups.cafe has no "returns"
```

**Fix.** Add the node to the config:

```ts title="autometa.config.ts"
modules: {
  groups: { cafe: { root: "src/groups/cafe", modules: ["returns"] } },
},
```

or let the folders declare every group and module at once, so a new one cannot be forgotten:

```ts title="autometa.config.ts"
modules: { discover: "src/groups" },
```

or remove it from the tree.

### `AM2506` {#am2506}

**Status:** emitted. **Severity:** error. **Exit code:** `3` (the feature cannot be loaded for a run).

**Meaning.** A feature is placed on a suite tree, and the tree this process holds has nothing that can build an environment to run it in: the project's files made no node, and no executor is installed either. The executor is installed by importing `@autometa/suite-tree`. It is missing when no file declared a root with `defineSuite()`, when the copy of the package that declared the nodes is not the copy the host loaded, or when something cleared the tree's registry. This is also what replaced the retired [AM2112](#am2112) for a project with no suite tree at all. The standalone runtime gives such a project an empty tree, so there each step is reported as undefined ([AM2101](#am2101)).

**Emitted by.** `@autometa/project` (`finishTreeEntry`, `packages/project/src/runtime/tree-entry.ts`), as a `ProjectError`.

**Message.**

```text
AM2506 error: Feature "features/orders.feature" is on a suite tree, but the tree in this process has no executor. Import @autometa/suite-tree (or @autometa/autometa) from the project's own files, so the same copy that declared the nodes runs them.
```

A project whose files made no node says so instead:

```text
AM2506 error: Feature "features/orders.feature" has no suite tree to run on: the project's files made no node, and nothing in this process can build an environment. Declare the root with defineSuite() from @autometa/autometa in a file listed under roots.steps.
```

**Triggered by.** A project with features and no `defineSuite()` call under `roots.steps`, run by a native runner. Or two copies of `@autometa/suite-tree` in one process, for example a project that imports the package from a path the host's bundler resolves to a different file than Node's.

**Fix.** Declare the root with `defineSuite()` in a file under `roots.steps`. If it is already there, import the package by its name from the project's own files, and keep one copy in `node_modules` (`pnpm why @autometa/suite-tree`).

### `AM2507` {#am2507}

**Status:** emitted. **Severity:** error. **Exit code:** `1` when it fails a step (the step that read the slot fails the scenario).

**Meaning.** A state slot was read in a scenario before anything set it. A step pack's private slots (`state` in `defineStepPack`) are the same: the message then names the pack, "of the step pack \"order-steps\"", and the hint lists the pack's steps and the steps of the nodes the pack is attached to. State is per scenario and starts empty, so a read that comes before the write is a missing step or a wrong order, and it stops there instead of handing the step `undefined`. The message names the slot, the phrase of a `response(...)` slot, the node that declares it, and the steps and hooks of the project whose handler text assigns it (`state.name = ...` or `.name.set(...)`; a hint read from the code, so a slot assigned through a variable or a helper is not listed).

**Emitted by.** `@autometa/suite-tree` (`stateUnset` in `packages/suite-tree/src/errors.ts`, called when a slot is read through `world.state` or through the node's `state` handles), as a `SuiteTreeError` with `code`.

**Message.**

```text
AM2507: State slot "placed" ("Place Order") of "api/orders" was read before anything set it in this scenario. Assigned by: "the customer orders {int} {drink}" (src/groups/api/orders/orders.steps.ts:9). If it is legitimately absent, check state.has("placed") first.
```

**Triggered by.** A scenario whose steps run in the wrong order:

```gherkin
Scenario: The total is checked before the order is placed
  Then the order total is 8        # reads state.placed, which "the customer orders ..." sets
```

**Fix.** Add the step that sets the slot before the step that reads it, or, when a value is legitimately absent, ask first: `state.has("placed")` on the world, or `state.placed.has()` on the node's handle. A slot set to `undefined` counts as set.

### `AM2508` {#am2508}

**Status:** emitted. **Severity:** error. **Exit code:** `3` when it is thrown while a project file loads.

**Meaning.** A node declares a state slot named `has`. `state.has(name)` asks whether a slot was set, so the name is reserved. The types report it first (`state slot name "has" is reserved: state.has(...) uses it`); this error is for code that is not type-checked.

**Emitted by.** `@autometa/suite-tree` (`stateNameReserved` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`.

**Message.**

```text
AM2508: state: "has" is reserved on "api/orders": state.has(name) uses it to ask whether a slot was set. Pick another name for the slot.
```

**Triggered by.**

```ts title="src/groups/api/orders/node.ts"
export const orders = api.module("orders", {
  state: { has: slot<boolean>() },   // AM2508
});
```

**Fix.** Rename the slot (`hasReceipt`, `receiptIssued`).

### `AM2509` {#am2509}

**Status:** emitted. **Severity:** error. **Exit code:** `3` when it is thrown while a project file loads.

**Meaning.** A node declares again a state slot it inherits, as another kind of slot: a `slot()` where an ancestor has a `response(...)`, a `response(...)` where an ancestor has a `slot()`, or a `response(...)` with another phrase. A descendant may declare an inherited slot again only as the same slot, and then both names share one value. The types compare the slot's value type (`state slot targetEnvironment is inherited with another type`); the types are gone at run time, so this error covers the kind and the phrase, which are what a node holds.

**Emitted by.** `@autometa/suite-tree` (`stateConflict` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`.

**Message.**

```text
AM2509: state: "placed" on "api/orders" is inherited from "api" as response("Place Order"), and redeclared as response("Order a Drink"). A slot may be redeclared only as the same kind of slot (and, for a response, with the same phrase). Use the inherited slot, or pick another name.
```

**Triggered by.**

```ts title="src/groups/api/node.ts"
export const api = root.group("api", { state: { placed: response<PlacedOrder>("Place Order") } });
```

```ts title="src/groups/api/orders/node.ts"
export const orders = api.module("orders", {
  state: { placed: response<PlacedOrder>("Order a Drink") },   // AM2509
});
```

**Fix.** Leave the slot to the group and use it from the module, or give the module's slot another name. A sibling group or module may use the name for a slot of its own.

### `AM2510` {#am2510}

**Status:** emitted. **Severity:** error. **Exit code:** `1` when it fails a step or hook.

**Meaning.** Something that belongs to a scenario was used where no scenario runs: state, or a facet's `attach`, `skip`, `scenario`, `feature` or `unique` in a scope that has none. It is also the code for state reached from a node that does not see the slot. State belongs to one scenario. It is not available outside a running step or hook, in a `BeforeFeature`, `AfterFeature`, `BeforeRule` or `AfterRule` hook (they run once per feature file or per rule), in a `BeforeAll`, `AfterAll`, `BeforeRun` or `AfterRun` hook or in the factory of a worker, run or feature fixture (no scenario runs there, whether the factory reads `state` on its world or calls a handle), or through the handle of a slot that is declared on a node the running step is not under (`one.state.mine.get()` in a step of a sibling group). A step pack's handle (`orderSteps.state.order.get()`, which reads only: `set` is on the `state` of the register callback) follows the same rules, and its slot is seen by the nodes that have the pack in `use` and the nodes below them: a step of a node that has no such pack on its chain is refused, and the message says so. A cleanup that a step or a scenario hook registered with `cleanup.add` runs with the node and the scenario of the registering step restored, so it reads state through `world.state` and through a handle; a callback a step or a cleanup leaves behind, once that step or cleanup is over, does not. The types leave `state` off the world of a feature hook, so this error is for code that is not type-checked, and for handles used from a helper. A handle called in the factory of a worker, run or feature fixture reads no scenario: the fixture outlives the one that happened to read it first.

**Emitted by.** `@autometa/suite-tree` (`stateUnavailable` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`.

**Message.**

```text
AM2510: cafe.state.order.get() was called outside a running step or hook. Call it from a step or a hook of "cafe" or a node below it.
AM2510: cafe.state.order.get() was called while the worker-scoped fixture "report" of "cafe" was being created. State belongs to one scenario, and the fixture outlives it: read the state in a step, and hand the fixture's value what it needs.
AM2510: The facet "receipts" used `attach` outside a scenario, in a worker-scoped hook or fixture, which has none. Call that check from a step, a Before or After hook or a scenario-scoped fixture.
```

**Triggered by.**

```ts title="src/groups/cafe/support.ts"
import { state } from "#groups/cafe";

export const lastOrder = state.order.get();   // evaluated when the file loads: no scenario is running
```

**Fix.** Read state inside a step or a `Before`/`After` hook, or in a helper that one of them calls. For set-up per feature file, keep the value in a module, not in state. A facet's method that uses `attach`, `skip` or `scenario` is called from a step, a `Before` or `After` hook or a scenario-scoped fixture; one that uses `feature` needs a scenario or a feature, and `unique` anything but the run scope. Its other methods work anywhere.

### `AM2511` {#am2511}

**Status:** emitted. **Severity:** error. **Exit code:** `3` when it is thrown while a project file loads.

**Meaning.** A name in a node's `fixtures` cannot be used. Five causes, each named in the message: the name is already a fixture of an ancestor (replace it with `override(...)`, or pick another name); the name is declared in two layers of the same node; the entry is marked `override(...)` and nothing is inherited under that name (an override replaces a fixture the node inherits, never one of its own layers); the name is a built-in of the world (`env`, `app`, `state`, `attach`, `log`, `skip`, `signal`, `cleanup`, `ensure`, `is`, `table`, `docString`, `feature`, `rule`, `scenario`, `step`, `ready`, `run`, `unique`, and Playwright's `page`, `context`, `request` and `browserName`, reserved on every runner); the name is not a plain identifier (`'order-service'`): a step finds the fixtures it reads by the names in its text (`app.orderService`), so a name has letters, digits, `_` and `$`, and does not start with a digit. TypeScript reports the first four as a missing property whose name is the advice; this is the run-time check for code that is not type-checked.

**Emitted by.** `@autometa/suite-tree` (`fixtureName` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`.

**Message.**

```text
AM2511: fixtures on "cafe": "till" is inherited from "root". Replace it with override(...), or pick another name.
AM2511: fixtures on "cafe": "orders" is declared in layers 1 and 2 of this node: pick another name.
AM2511: fixtures on "cafe": "clock" is marked override(...), but nothing is inherited under that name. Declare it without override(...).
AM2511: fixtures on "cafe": "state" is a built-in name of the world: pick another name.
AM2511: fixtures on "cafe": "ready" is a built-in name of the world: pick another name.
AM2511: fixtures on "cafe": "page" is a built-in name of the world: page, context, request and browserName are Playwright's fixtures there, and are reserved on every host so a suite can move to Playwright. Pick another name.
AM2511: fixtures on "cafe": "order-service" is not a plain identifier. A step finds the fixtures it reads by the names in its text (app.name), so a name needs letters, digits, _ and $ and cannot start with a digit: write orderService, not 'order-service'.
```

**Triggered by.**

```ts title="src/groups/cafe/node.ts"
export const cafe = root.group("cafe", {
  fixtures() {
    return { till: () => new Till() };   // AM2511: the root already declares "till"
  },
});
```

**Fix.** Write `till: override(({ till }) => ...)` to replace the inherited fixture, or give the new one another name. In a node that uses `layers(...)`, declare each name once.

### `AM2512` {#am2512}

**Status:** emitted. **Severity:** error. **Exit code:** `3` when it is thrown while a project file loads.

**Meaning.** An `override(factory, { scope })` names a narrower scope than the fixture it replaces. A fixture's scope is a promise to everything that reads it: a worker-scoped `db` that becomes per-scenario would be built again for every scenario, and fixtures that read it as a worker-wide value would see a different one each time. An override may widen a scope (`scenario` to `worker`) and may leave it alone; it may not narrow it.

**Emitted by.** `@autometa/suite-tree` (`overrideNarrows` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`. TypeScript reports the same mistake at the declaration.

**Message.**

```text
AM2512: fixtures on "cafe": override of "db" names the scenario scope, but "db" is worker-scoped where it is inherited. An override may widen a scope, never narrow it: every other fixture that reads it counts on its scope. Drop the scope to keep it, or declare a new fixture under another name.
```

**Triggered by.**

```ts title="src/groups/cafe/node.ts"
export const cafe = root.group("cafe", {
  fixtures({ override }) {
    return { db: override(({ env }) => connect(env.CAFE_DB), { scope: "scenario" }) };   // AM2512: "db" is a worker fixture
  },
});
```

**Fix.** Remove `{ scope }` to keep the inherited scope, or name `run` (wider than `worker`). If the group needs a per-scenario database, declare it under another name.

### `AM2513` {#am2513}

**Status:** emitted. **Severity:** error. **Exit code:** `1` when it fails a step or hook.

**Meaning.** A fixture, or a hook, read a fixture of a narrower scope. A fixture may read only fixtures of its own scope or a wider one: a `run` fixture reads `run`; a `worker` fixture reads `run` and `worker`; a `vu` fixture reads `run`, `worker` and `vu`; a `feature` fixture reads `run`, `worker` and `feature`; a `scenario` fixture reads anything. `vu` and `feature` cannot read each other: a virtual user of a load keeps theirs from one feature file to the next, and every user shares a feature file's. A worker or run fixture's world has no scenario in it, and the hooks that run once per worker or run have the same world. TypeScript turns the read into an error when it can see it; this is the run-time check that covers the rest, including a fixture that hands a narrower one on unchanged, which compiles. The message names both fixtures, with the scope of each and the node that declares the narrower one. `current()` is not a way round it: called while a factory runs, it is refused ([AM2502](#am2502)).

**Emitted by.** `@autometa/suite-tree` (`scopeViolation` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`, thrown by the read.

**Message.**

```text
AM2513: the fixture "report" is worker-scoped, and it read the fixture "order", which is scenario-scoped (declared on "cafe"). A worker-scoped fixture or hook can read only fixtures of its own scope or a wider one. Make "order" worker-scoped or wider, or read it from something scenario-scoped.
```

**Triggered by.**

```ts title="src/groups/cafe/node.ts"
fixtures({ layers, fixture }) {
  return layers(
    { order: () => new Order() },                                        // per scenario
    { report: fixture(({ app }) => app.order, { scope: "worker" }) },    // AM2513 on the first read
  );
}
```

**Fix.** Make the narrower fixture as wide as the one that reads it, or move the read to a fixture of the narrower scope.

### `AM2514` {#am2514}

**Status:** emitted. **Severity:** error. **Exit code:** `1` when it fails a step or hook.

**Meaning.** A fixture was read from a place that cannot see it. A fixture's factory reads the fixtures its node inherits and those of the layers above its own (`fixtures({ layers }) { return layers({...}, {...}) }`): not a fixture of its own layer, a later layer, or itself. Because a fixture reads only what was declared before it, a cycle cannot be written. TypeScript reports the read as a message type when it can see it (and as an error when the fixture is handed on unchanged); this is the run-time check for the rest. `ready(name)` is refused the same way when the name is not a fixture the reader sees, and the message lists the names it does see.

**Emitted by.** `@autometa/suite-tree` (`fixtureNotVisible` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`, thrown by the read.

**Message.**

```text
AM2514: the fixture "orders" read the fixture "audit", which this node declares in layer 2: a factory reads the fixtures its node inherits and those of the layers above its own, not its own layer or a later one.
AM2514: a step or hook of "cafe" read the fixture "nope", which is not a fixture it can see. It sees db, stub, http.
```

**Triggered by.**

```ts title="src/groups/cafe/node.ts"
fixtures({ layers }) {
  return layers(
    { orders: ({ app }) => new Orders(app.audit) },   // AM2514: "audit" is in the layer below
    { audit: () => new Audit() },
  );
}
```

**Fix.** Move the fixture that is read into an earlier layer, or into the node's parent.

### `AM2515` {#am2515}

**Status:** emitted. **Severity:** error. **Exit code:** `1` when it fails a step or hook.

**Meaning.** A fixture's factory threw, or returned a promise that rejected, while the fixture was being created. The fixture is not created again in that scope: every later read in the scope fails with this same error, so a worker-scoped database that could not connect fails each scenario quickly instead of trying again for each. The error's `cause` is the original. The same code reports a fixture that was still being created when its scope ended and did not finish in the short wait (two seconds) the scope allows: the cleanups the factory had registered by then are undone first, the scope's other teardowns run, and the end of the scope names the abandoned fixture. If the factory finishes later, what it registered after that is undone, and a failure there is reported as a process warning with this code (`The worker-scoped fixture "db" finished after its scope ended, and closing what it opened failed: ...`), because the scope has already reported. That warning is masked like the errors of a step: a registered secret in the reason shows as `‹KEY›`.

**Emitted by.** `@autometa/suite-tree` (`fixtureFailed` and `fixtureAbandoned` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code` and `cause`. An AM-coded error of the suite tree thrown inside a factory (a scope violation, say) is passed on as it is.

**Message.**

```text
AM2515: The worker-scoped fixture "db" (declared on "root") could not be created: connect ECONNREFUSED 127.0.0.1:27017
AM2515: The worker-scoped fixture "db" was still being created 2000 ms after its scope ended, so it was abandoned: the cleanups it registered so far were run, and the ones it registers later run if it ever finishes. Give its factory a timeout, or stop it when its `signal` aborts.
```

**Triggered by.**

```ts title="src/groups/cafe/node.ts"
fixtures: () => ({
  db: fixture(async () => connect("mongodb://127.0.0.1:27017/cafe"), { scope: "worker" }),   // AM2515 when the connection is refused
})
```

**Fix.** Fix the cause the message gives. Read `error.cause` for the original error and its stack. For an abandoned fixture, give the factory a timeout, or pass its `signal` on (`connect(url, { signal })`): the signal aborts when the scope starts to end.

### `AM2516` {#am2516}

**Status:** emitted. **Severity:** error. **Exit code:** `1` when it fails a step or hook.

**Meaning.** A fixture was read, or a cleanup registered, after the scope that holds it ended: the scenario, feature file, worker or run was already torn down. This happens when a callback outlives its scope (a timer a step left running, a promise nobody awaited) and reaches for a fixture, or calls `cleanup.add(...)` too late to be run. While the scope is unwinding, its teardowns can still read the fixtures that are ready; they cannot create one that was never read.

**Emitted by.** `@autometa/suite-tree` (`scopeEnded` and `cleanupAfterEnd` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`.

**Message.**

```text
AM2516: a step or hook of "cafe" read the fixture "db" after its worker scope ended. Read it while the worker is running, not from a callback that outlives it.
AM2516: cleanup.add("close socket", fn) was called after its scenario scope ended, so it can never run. Register cleanups while the fixture or step runs, not from a callback that outlives its scope.
```

**Triggered by.**

```ts title="src/groups/cafe/steps.ts"
When("the till reports in", ({ app }) => {
  setTimeout(() => app.db.save({ report: true }), 5_000);   // AM2516 when the worker ended first
});
```

**Fix.** Finish the work before the step ends (await it), or stop the callback in a `cleanup.add(...)`, registered while the step or fixture is running.

### `AM2517` {#am2517}

**Status:** emitted. **Severity:** error. **Exit code:** `1` when it fails a step or hook.

**Meaning.** A fixture whose factory is asynchronous (it returns a promise) was read before it was ready. In a worker of the standalone runtime every `run` fixture is one, whatever its factory returns, because it is built in the command's process. A fixture is created on its first read, and a plain read is synchronous, so an asynchronous factory has to be awaited before the code that reads it starts. A step, a hook and a fixture's factory wait for the fixtures their own text reads (`app.db`, or `{ db }` destructured from `app`). A plain read made anywhere else is not waited for: a helper in another file that calls `current()`, a page object, a handler passed through a wrapper. Such a read passes when something else made the fixture ready first and fails when it did not, so the same helper can pass in a full run and fail when its scenario runs alone, first in its worker. The error is not kept as the fixture's failure: the read started the fixture, and a later step that names it waits for it and reads it.

**Emitted by.** `@autometa/suite-tree` (`fixtureNotReady` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`. For a run fixture read in a worker the first sentence says so: `read the run fixture "menu" before it was ready: with workers it is built in the command's process, and arrives asynchronously.`

**Message.**

```text
AM2517: a step or hook of "cafe" read the fixture "db", whose factory is asynchronous, before it was ready. A step, a hook and a factory wait for the fixtures their own text names; a read made anywhere else (a helper, a page object, a handler behind a wrapper) is not waited for. Await it there: await ready("db"), on the world or on current().
```

**Triggered by.**

```ts title="src/support/orders.ts"
export function saveOrder(order: Order) {
  return root.current().app.db.insert(order);   // AM2517: no step names "db", and its factory is asynchronous
}
```

**Fix.** Name the fixture in the step or hook that needs it (`({ app }) => app.db.query(...)`), pass the value to the helper as an argument, or let the helper await it with `ready`:

```ts title="src/support/orders.ts"
export async function saveOrder(order: Order) {
  const db = await root.current().ready("db");
  return db.insert(order);
}
```

### `AM2518` {#am2518}

**Status:** emitted. **Severity:** error. **Exit code:** `1` when it fails a step or hook.

**Meaning.** A fixture reads a name that the layer it is declared in overrides. A fixture reads what is visible where it is declared: what the node inherits, and the layers above its own. An `override(...)` replaces an inherited fixture for the layers below it, so a fixture in the same layer still sees the inherited value. That is almost never what its author means, so the read stops instead of returning the inherited value. The override's own factory reading the inherited fixture under its own name is what an override is for, and is not an error.

**Emitted by.** `@autometa/suite-tree` (`readsShadowedFixture` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`, thrown by the first read of the fixture. A warning that says the same is given when the project is planned (see the reference).

**Message.**

```text
AM2518: the fixture "refunds" reads the inherited fixture "http", but its own layer (layer 1 of "shop") overrides "http" beside it, so it would not see the override. Move the fixture "refunds" to a later layer: layers({ http: override(...) }, { ... }).
```

**Triggered by.**

```ts title="src/groups/shop/node.ts"
fixtures({ override }) {
  return {
    http: override(({ http }) => http.with({ baseUrl: "/shop" })),
    refunds: ({ http }) => new Refunds(http),   // AM2518: "http" is overridden in this layer
  };
}
```

**Fix.** Put the fixture in a later layer, where it reads the override:

```ts title="src/groups/shop/node.ts"
fixtures({ layers, override }) {
  return layers(
    { http: override(({ http }) => http.with({ baseUrl: "/shop" })) },
    { refunds: ({ http }) => new Refunds(http) },
  );
}
```

### `AM2519` {#am2519}

**Status:** emitted. **Severity:** warning. **Exit code:** 0 (warnings never change it).

**Meaning.** When the project is planned, a fixture's factory text mentions a name that the layer it is declared in overrides. It is the early form of [AM2518](#am2518), which stops the first read of the fixture at run time. The plan reads the text of the factory, so it can warn about a variable, or a word inside a string, that merely has the fixture's name (`const note = "the http client"`); the run-time error is exact. A read the text does not show (through a helper) is not warned about, and is found when it runs.

**Emitted by.** `@autometa/project` (`collectTreeDefinitions` in `packages/project/src/tree/collect.ts`), as a `ProjectDiagnostic`.

**Message.**

```text
The fixture "refunds" of "shop/returns" seems to read "http", but its own layer (layer 1) overrides "http", so it would read the inherited one and fail with AM2518. Move "refunds" to a later layer: layers({ http: override(...) }, { ... }).
```

**Triggered by.** A node whose `fixtures` returns one object with `http: override(...)` and a fixture that reads `http`; see [AM2518](#am2518).

**Fix.** Move the fixture to a later layer, as [AM2518](#am2518) shows. A false alarm (a variable that is not the fixture) can be avoided by renaming the variable.

### `AM2520` {#am2520}

**Status:** emitted. **Severity:** error. **Exit code:** `1` when it fails a step or hook.

**Meaning.** A step or hook ended while the fixtures its text names were still being prepared: its timeout came first. Its handler is not started afterwards, because it would run after the report, against a scenario that has moved on, and the call fails with this code instead of returning as if it had run. It matters most for `BeforeAll` and `BeforeRun`, which run once per process: the outcome is kept, so every later feature fails with the same error instead of going on without the set-up. An `AfterAll` or `AfterRun` that ended this way is reported as a failure of the end of the run.

**Emitted by.** `@autometa/suite-tree` (`endedBeforeReady` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`. For an ordinary step or hook the timeout error is what the report shows; this one is the abandoned handler's own outcome.

**Message.**

```text
AM2520: the worker-scoped hook of "root" ended before the fixtures it names were ready, so its handler was not run. A fixture that takes longer to create than the step or hook may run needs a longer timeout, or a faster factory.
```

**Triggered by.**

```ts title="src/suite.ts"
fixtures: ({ fixture }) => ({
  db: fixture(async () => connect(), { scope: "worker" }),   // takes 40 s to connect
}),
// ...
BeforeAll(({ app }) => app.db.seed());   // with a 10 s hook timeout, the hook ends before db is ready: AM2520 for every feature
```

**Fix.** Make the factory faster, or raise the timeout the host gives hooks so that it covers the fixtures a hook names (the hook timeout of your test runner or of the project's timeouts), or move the slow set-up out of the fixtures that the hook names.

### `AM2521` {#am2521}

**Status:** emitted. **Severity:** error. **Exit code:** `3` when it is thrown while a project file loads (a node's `env` is evaluated at the top of a file).

**Meaning.** An env declaration is not valid. A node sees the keys of every node above it, so a key it names that a parent already has can only be **refined** (`parent.KEY.required()`, `.default()`, `.narrow()`, `.secret()`): writing a new variable under an inherited key would widen or change its type, and is refused. The same code covers a refinement used under another key, a schema built for another node, and a default that the variable would refuse: text that does not parse, or a value (of any type) that fails the key's `narrow` guard. Defaults are checked where the schema is declared, so a bad one stops the project load rather than the first scenario. When the declaration is a node's `env`, the message begins `on "<node>":`, so the node is named. A secret's default is never printed.

**Emitted by.** `@autometa/env` (`invalidEnv` in `packages/env/src/errors.ts`), as an `EnvError` with `code`, thrown by `defineEnv`, `schema.extend`, the builders and the declaration of a node.

**Message.**

```text
AM2521: env key CAFE_URL is inherited: refine it with parent.CAFE_URL.required(), .default(), .narrow() or .secret(). A new variable cannot replace it.
```

**Triggered by.**

```ts title="src/groups/loyalty/node.ts"
import { e } from "@autometa/autometa";
import { root } from "../../suite";

export const loyalty = root.group("loyalty", {
  env: () => ({ CAFE_URL: e.string() }),   // AM2521: CAFE_URL is the root's
});
```

**Fix.** Refine the key through the handle, or pick another name:

```ts title="src/groups/loyalty/node.ts"
export const loyalty = root.group("loyalty", {
  env: (parent) => ({ CAFE_URL: parent.CAFE_URL.required() }),
});
```

A schema built for another node, a `defineEnv({...})` given to a group or module, is the same code, and it is also a compile error that carries the same advice, so it is caught before the project loads:

```ts title="src/groups/loyalty/node.ts"
export const loyalty = root.group("loyalty", {
  env: defineEnv({ CAFE_TIER: e.string().optional() }),   // AM2521: not built from the parent's
});
```

```text
Type 'unknown' is not assignable to type '"AM2521: this env is not built from its parent: write env: (parent) => ({ ... }), or extend the parent schema with parentEnv.extend((parent) => ({ ... }))" | { ... }'.
```

```ts title="src/groups/loyalty/node.ts"
export const loyalty = root.group("loyalty", {
  env: () => ({ CAFE_TIER: e.string().optional() }),
});
```

### `AM2522` {#am2522}

**Status:** emitted. **Severity:** error. **Exit code:** `3` when it is thrown while a project file loads.

**Meaning.** A node's `requires` is neither the name of a requirement set nor a list of keys of the node's own env. A key that the node's env does not have could never be read by a step of the node, so it is refused where it is written.

**Emitted by.** `@autometa/suite-tree` (`requiresInvalid` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`, thrown by `defineSuite`, `root.group` and `group.module`.

**Message.**

```text
AM2522: requires on "loyalty": "CAFE_LOYALTY_KEY" is not a key of this node's env. Its keys are CAFE_NAME, CAFE_URL. To use a requirement set from the config, write its name as a string.
```

**Triggered by.**

```ts title="src/groups/loyalty/node.ts"
export const loyalty = root.group("loyalty", {
  requires: ["CAFE_LOYALTY_KEY"],   // AM2522 when neither the root nor this node declares the key
});
```

**Fix.** Declare the key in the node's `env` (or an ancestor's), or write the name of a set from the config's `env.requirements` as a string.

### `AM2523` {#am2523}

**Status:** emitted. **Severity:** error. **Exit code:** `2` when the project is loaded (a finding about the project); `1` when it is first thrown at run time by a node that a load did not check.

**Meaning.** A node's `requires` names a requirement set that the config does not define under `env.requirements`. A name from the config is a string; a list of keys is an array.

**Emitted by.** `@autometa/project` (`collectTreeDefinitions` in `packages/project/src/tree/collect.ts`), as a diagnostic on the loaded project, and `@autometa/suite-tree` (`requirementSetUnknown`), as a `SuiteTreeError` when a scenario of the node starts.

**Message.**

```text
AM2523 error: requires on "payments" names the requirement set "paymnets", which the config does not define under env.requirements. Define it there, or write a list of keys: requires: ["paymnets"].
```

The run-time error has the same text with the sets the config does define added after the first sentence (`The config defines "payments".`).

**Triggered by.**

```ts title="src/groups/payments/node.ts"
export const payments = root.group("payments", { requires: "paymnets" });   // a typo of "payments"
```

**Fix.** Correct the name, or define the set:

```ts title="autometa.config.ts"
env: { requirements: { payments: { allOf: ["CAFE_TOKEN", "CAFE_URL"] } } },
```

### `AM2524` {#am2524}

**Status:** emitted. **Severity:** error. **Exit code:** `1` when it fails a step, a hook or a fixture. [`autometa env check`](./cli.md#autometa-env-check) reports it before a run, for each selected node it would fail, and exits `7` or `78`; for a `.env` file that cannot be read it exits `2`.

**Meaning.** The env of a node could not be resolved for the profile that is running: a required key has no value in any layer (the `.env` files, the process environment) and no default, or a value does not parse (`CAFE_SEATS=many` for an `e.int()`), or fails its `narrow` guard. One report names every such key of the node at once, with the layer each bad value came from, and a `note:` line for anything that changed what was read (a `.local` file skipped because `CI` is set, a profile name that cannot be part of a file name). A blank value counts as not set. A `.env` file that cannot be read gives the same code: a quoted value that is never closed is reported with the file and the line it starts on, and a file the process may not read (`.env cannot be read: EACCES`) is reported with its name and the file system's reason. A secret's value is never printed, in the report or in the text of a schema issue: the report says where the schema objected.

**Emitted by.** `@autometa/env` (`envProblem` in `packages/env/src/resolve.ts`), as an `EnvError` with `code`, thrown by the first step, hook or fixture of the node that reads `env`. `@autometa/cli` reports the same message before the run: [`autometa run`'s preflight](./cli.md#the-preflight) prints it in an `Env` section for each selected node that would fail, with the number of scenarios that fail on it, and the run goes on (`--strict` stops it, exit code `4`).

**Message.**

```text
AM2524: The env of "loyalty" could not be resolved for the profile "default":
  missing: CAFE_LOYALTY_KEY (no value in .env, the process environment, and no default)
  invalid: CAFE_SEATS: expected a whole number, got "many" (from file:.env:2)
```

**Triggered by.** A node whose env has a key nothing sets, or a value that does not parse:

```ts title="src/groups/loyalty/node.ts"
export const loyalty = root.group("loyalty", {
  env: (parent) => ({ CAFE_LOYALTY_KEY: parent.CAFE_LOYALTY_KEY.required() }),
});
```

```bash title=".env"
CAFE_SEATS=many
```

A quote that is never closed:

```bash title=".env"
CAFE_NOTE="hello
```

```text
AM2524: .env:1: the double-quoted value of CAFE_NOTE is never closed (put the closing " on the line, or remove the quote).
```

**Fix.** Set the key in `.env`, `.env.<profile>`, `.env.local` or the process environment, correct the value, or give the key a default. To skip the scenarios of a node when a key is not set, rather than fail them, add `requires: ["CAFE_LOYALTY_KEY"]` to it.

### `AM2525` {#am2525}

**Status:** emitted. **Severity:** error. **Exit code:** `1` when it fails the scenario. [`autometa env check`](./cli.md#autometa-env-check) reports it before a run, for each selected node it would fail, and exits `7` or `78`.

**Meaning.** A node's `requires` is not met, and the profile's `env.onMissing` is `"fail"`. Without it the scenario is skipped; with it, a profile such as CI that must run everything fails when a key is missing, instead of reporting a green run that skipped half of it.

**Emitted by.** `@autometa/suite-tree` (`requirementUnmet` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`, thrown by the scenario's first step. `@autometa/cli` reports it before the run, in the same `Env` section of [`autometa run`'s preflight](./cli.md#the-preflight) as AM2524.

**Message.**

```text
AM2525: "loyalty/gold" requires env CAFE_GOLD_CARD, which the profile "ci" does not set. The profile says env.onMissing is "fail", so the scenario fails instead of being skipped.
```

**Triggered by.**

```ts title="autometa.config.ts"
environments: { ci: { env: { onMissing: "fail" } } },
```

with `requires: ["CAFE_GOLD_CARD"]` on a node and no value for it in the `ci` profile.

**Fix.** Set the key for the profile, or remove `onMissing: "fail"` from it to skip instead.

### `AM2526` {#am2526}

**Status:** emitted. **Severity:** warning. **Exit code:** 0 (warnings never change it).

**Meaning.** A node's `requires` names a requirement set from the config (`env.requirements`), and the set lists a key that no env of the node or of a node above it declares, at any depth of its nested `allOf` and `anyOf`. A set is written once and used by nodes that declare different keys. A key the node's env lacks is still looked up in the `.env` files and the process environment, but it is not typed and not checked, which is rarely what a misspelled key means. The scenario is not affected: the plan only warns.

**Emitted by.** `@autometa/project` (`collectTreeDefinitions` in `packages/project/src/tree/collect.ts`), as a diagnostic of the model with `code`, `severity` and the node.

**Message.**

```text
AM2526: The requirement set "payments", which "payments" requires, lists CAFE_TOKN, but no env of "payments" or above declares CAFE_TOKN. It is looked up in the .env files and the process environment only. Declare it, or check the spelling.
```

**Triggered by.**

```ts title="autometa.config.ts"
env: { requirements: { payments: { allOf: ["CAFE_TOKN", "CAFE_URL"] } } },   // CAFE_TOKN is a typo
```

```ts title="src/groups/payments/node.ts"
export const payments = root.group("payments", { requires: "payments" });   // the root declares CAFE_TOKEN and CAFE_URL
```

**Fix.** Correct the key in the set, or declare it in the env of the node or of one above it.

### `AM2527` {#am2527}

**Status:** emitted. **Severity:** error. **Exit code:** `3` when it is thrown while a project file loads.

**Meaning.** Two different step packs with one name are in use on one chain of nodes: a node lists a pack whose name another pack, on a node above it or in the same `use`, already has. A pack is known by its name in plans, reports and the model (a step of a pack names it), so two packs on one chain need two names. The same pack listed again, on a node below or twice in one list, is not an error: it is one pack, attached once.

**Emitted by.** `@autometa/suite-tree` (`packNameTaken` in `packages/suite-tree/src/errors.ts`, called by `use`), as a `SuiteTreeError` with `code`.

**Message.**

```text
AM2527: use on "shop": a step pack named "greeting" is already in use on a node above, and this one is another pack with the same name. A pack is known by its name in plans and reports, so two packs on one chain need two names. Rename one with defineStepPack("another-name", ...).
```

**Triggered by.**

```ts title="src/groups/shop/node.ts"
import { greeting as fromAPackage } from "some-steps";
import { greeting } from "../../packs/greeting";      // another pack, also named "greeting"

export const root = defineSuite({ use: [fromAPackage] });
export const shop = root.group("shop", { use: [greeting] });   // AM2527
```

**Fix.** Give your own pack another name, or attach only one of them on the chain.

### `AM2528` {#am2528}

**Status:** emitted. **Severity:** error. **Exit code:** `3` when it is thrown while a project file loads.

**Meaning.** A step pack is attached to a node that lacks something the pack needs, and the compiler did not say so: the declaration is not type-checked (JavaScript, or a cast). The types report the same mistake first, with every missing piece named (`step pack http-status needs http, statusCode, which this node does not provide`). At run time only what is data can be checked: the **parameter types** the pack lists in `requires.parameterTypes`, which the node or a node above it must register, and the **anchor** of a pack written as `defineStepPack(backOffice, ...)`, which the node must be below. What a `need<T>()` asks of the world is a type, and a type is gone at run time.

**Emitted by.** `@autometa/suite-tree` (`packNeedsNotMet` in `packages/suite-tree/src/errors.ts`, called by `use`), as a `SuiteTreeError` with `code`.

**Message.**

```text
AM2528: use on "shop": the step pack "http-status" needs the parameter type {statusCode}, which this node does not provide. Attach the pack to a node that provides what it needs, or declare that on this node or above it.
AM2528: use on "public": the step pack "admin-extras" is typed by "admin", and this node is not below it: an anchored pack attaches to its anchor's descendants. Attach the pack to a node that provides what it needs, or declare that on this node or above it.
```

**Triggered by.**

```ts title="src/groups/shop/node.ts"
import { httpStatus } from "some-steps";   // requires the parameter type {statusCode}

export const root = defineSuite({});           // registers no {statusCode}
export const shop = root.group("shop", { use: [httpStatus] });   // AM2528 (a compile error as well)
```

**Fix.** Register the parameter type on the node or above it (`parameterTypes: [statusCode]`), or attach the pack to a node that has it. For an anchored pack, attach it to the anchor or a node below it.

### `AM2529` {#am2529}

**Status:** emitted. **Severity:** error. **Exit code:** `3` when thrown while loading a node or step pack.

**Meaning.** Two `response<T>(phrase)` slots in the same node chain (across ancestor/descendant nodes or attached step packs) declared the same business phrase. Generic outcome steps (`my "{response}" request succeeded`) look up responses by phrase, so each slot in one chain must have a unique phrase. Redeclaring the same slot name with the same phrase on a descendant node and re-attaching the exact same pack instance on a descendant node remain valid.

**Emitted by.** `@autometa/suite-tree` (`responsePhraseTaken` in `packages/suite-tree/src/errors.ts`, called from `packages/suite-tree/src/node.ts` and `packages/suite-tree/src/packs.ts`).

**Message.**

```text
AM2529: response("Place Order") on step pack "orders-v2" (slot "order") on "api/orders" shares a phrase with slot "placed" on "api/orders". Each response slot in a node chain must have a unique phrase so {response} steps identify one exchange. Pick another phrase.
```

**Triggered by.**

```ts
const pack = defineHttpSteps("orders-v2", {
  responses: { order: "Place Order" },
  actions: { /* ... */ },
});

const api = root.group("api", { state: { placed: response("Place Order") } });
api.module("orders", { use: [pack] }); // AM2529
```

**Fix.** Give each response slot a distinct business phrase (for example `"Submit V2 Order"`), or re-attach the existing pack instance instead of creating a second pack with the same phrase.

### `AM2530` {#am2530}

**Status:** emitted. **Severity:** warning. **Exit code:** 0 (warnings never change it).

**Meaning.** A key declared `.secret()` resolved to a value shorter than six characters. The redactor leaves a value that short alone, because it would match ordinary text (a secret of `pin` would damage every word that contains it), so the key is **not masked**: its value can appear in an error, a log line, an attachment or the Messages stream. The run carries on. The warning names the key and never the value, and it is given once per key per process. An unset or empty key is not a short secret and does not warn. Variables that are only secret-looking by name (`SERVICE_TOKEN`, with no `.secret()` in an env) are never warned about: a name is a guess, and a value under the floor is skipped silently. A name listed in `reporting.redact` is declared, so a short value of it is warned about the same way.

**Emitted by.** `@autometa/env` (`registerSecrets` in `packages/env/src/redact.ts`), as a Node process warning of type `AutometaEnvWarning` with `code` `AM2530`, the first time the env that declares the key is read.

**Message.**

```text
AM2530: CAFE_PIN is declared secret but is shorter than 6 characters, so it is not masked. Use a longer value, or do not declare it secret.
```

**Triggered by.**

```ts title="src/suite.ts"
export const root = defineSuite({ env: defineEnv({ CAFE_PIN: e.string().secret() }) });
```

with `CAFE_PIN=4821` in `.env`.

**Fix.** Use a value of six characters or more, or drop `.secret()` if the value is a setting rather than a credential. Do not rely on the key being masked while it is short.

### `AM2531` {#am2531}

**Status:** emitted. **Severity:** warning. **Exit code:** 0 (warnings never change it).

**Meaning.** When the project is planned, a fixture's factory, or a process hook (`BeforeRun`, `AfterRun`, `BeforeAll` or `AfterAll`), names a fixture of a narrower scope than the scope it runs in. A factory or hook reads only fixtures of its own scope or a wider one, so the run refuses that read with [AM2513](#am2513) when it happens, which is when the first feature that reads it starts. This is the plan-time form of AM2513, and a warning rather than an error: the plan reads the text of the factory or hook, as the run does to find the fixtures it waits for, so it can warn about a variable, or a word in a string, that merely has a fixture's name. The run-time error is exact. A read the text does not show (through a helper, or a cast) is not warned about, and is found when it runs.

**Emitted by.** `@autometa/project` (`collectTreeDefinitions` in `packages/project/src/tree/collect.ts`), as a `ProjectDiagnostic`, from the reads `@autometa/suite-tree` found in the text when the fixture or hook was declared (`narrowerReads` in `packages/suite-tree/src/fixtures.ts`).

**Message.**

```text
The fixture "menu" of "shop" (worker-scoped) appears to read the fixture "till", which is scenario-scoped. A worker-scoped fixture can read only fixtures of its own scope or a wider one, so the read fails with AM2513 when it runs.
```

```text
The BeforeRun hook of "shop" (run-scoped) appears to read the fixture "till", which is scenario-scoped. A run-scoped hook can read only fixtures of its own scope or a wider one, so the read fails with AM2513 when it runs.
```

**Triggered by.** A worker-scoped (or run- or feature-scoped) fixture whose factory names a scenario fixture it can see, or a process hook that names a fixture narrower than the hook's scope:

```ts
export const shop = root.group("shop", {
  fixtures: ({ fixture, layers }) =>
    layers(
      { till: fixture(() => "till") },
      { menu: fixture(({ app }) => "menu of " + app.till, { scope: "worker" }) }, // AM2531: "till" is scenario-scoped
    ),
});
export const { BeforeRun } = shop;
BeforeRun(({ app }) => app.till); // AM2531: a run-scoped hook reads a scenario fixture
```

**Fix.** Give the fixture the scope of what it reads, or move the read out of the wider scope: a worker fixture that needs per-scenario data should be read by a step or a scenario fixture instead, which can read the scenario's fixtures. A false alarm (a variable, or a word in a string, that has a fixture's name) can be avoided by renaming the variable. The check does not change what a run does; AM2513 is still the error when the read happens.

### `AM2532` {#am2532}

**Status:** emitted. **Severity:** warning. **Exit code:** 0 (warnings never change it; `verify --strict` exits 4 with it).

**Meaning.** A selected feature runs on a config group or module (in `modules.groups`) that the suite tree gives no node. A missing node is an empty node, not an error: the feature runs on the nearest ancestor that has one, with that ancestor's steps and hooks. That is the inheritance rule. This warning is the safety net for the usual accident, a node file that never loaded, where the steps or hooks the group meant to have are silently not used. It is raised only for a feature the selection picks, so a `-g` or `-m` run that skips a sibling's files stays quiet. A node with no selected feature is not reported.

**Emitted by.** `@autometa/project` (`withoutNodeFindings` in `packages/project/src/pure/resolve.ts`), for a project loaded with a suite tree, when the model is resolved against the selection.

**Message.**

```text
The config declares module "shipping/tracking", but the suite tree has no node for it. Feature "groups/shipping/tracking/tracking.feature" runs on "shipping/tracking", so it runs on "root" instead, with that node's steps and hooks. Fix it by declaring the node in a node file: root.group("shipping").module("tracking"), or, if its node file exists and was not loaded, by listing that file in roots.steps (or modules.relativeRoots.steps).
```

**Triggered by.** A group or module the config declares, that no node file declares, with a selected feature in its folder:

```ts
// autometa.config.ts: modules.groups.shipping = { root: "groups/shipping", modules: ["tracking"] }
// No file calls root.group("shipping") or .module("tracking"), so
// groups/shipping/tracking/tracking.feature runs on the root, and AM2532 is reported.
```

**Fix.** Declare the node in a node file under the group's folder, as the chain from the root: `root.group("shipping")` for a group, `root.group("shipping").module("tracking")` for a module, and `root.group("shop").module("returns").module("late")` for a submodule. If the node file already exists and the config's `roots.steps` does not list it, list it there. A group or module with no node is fine when its features do not need the node's steps or hooks: the warning is there so that the run you meant to have is the one you get.

### `AM2533` {#am2533}

**Status:** emitted. **Severity:** error. **Exit code:** 3 (a load error, as [AM2503](#am2503)).

**Meaning.** A second `defineSuite()` ran in this process from a file other than the one that declared the root already in the registry. A project has one root: every group and module hangs off it, and the project's step files take their `Given`, `When` and `Then` from it. A second root would replace the first without a word, and every step and hook of the first would be lost with no message. The check compares the file each root was declared in, not the line. The same file evaluated again (a re-import, a second module format, a watch reload whose lines moved) still replaces its root. Two `defineSuite()` calls in one file are not caught: the rule is "one per project", and a file-level check can follow if it is ever reported.

**Emitted by.** `@autometa/suite-tree` (`createNode` in `packages/suite-tree/src/node.ts`, through `rootFromOtherFile` in `packages/suite-tree/src/errors.ts`), when `defineSuite()` runs. It is thrown while a step file loads, so the project loader reports it under its own code like any [diagnostic thrown while a file loads](#a-diagnostic-thrown-while-a-file-loads), without a stack, and `autometa run` (its preflight, and `--standalone`) and `autometa verify` stop with exit code 3 and name both call sites.

**Message.**

```text
AM2533 error: defineSuite() at steps/shop.steps.ts:4 would replace the root declared at steps/root.steps.ts:3, which is still registered in this process. A project has one root. A second project or profile loads in its own process, or after the host resets the registry.
```

**Triggered by.** Two files of one project each call `defineSuite()`:

```ts
// steps/root.steps.ts: the root of the project
export const root = defineSuite({});

// steps/shop.steps.ts: AM2533, a second root from another file
export const shopRoot = defineSuite({});
```

**Fix.** Keep one `defineSuite()` per project, in the file the config's `roots.steps` lists first, and declare the rest of the tree from it with `root.group(...)` and `group.module(...)`. A second project, or a second profile of one project, loads in its own process. When one process must load both, have the host call `resetRegistry()` from `@autometa/suite-tree` before each load, as the project loader does.

### `AM2534` {#am2534}

**Status:** emitted. **Severity:** error. **Exit code:** 1 (the host reports the feature file as failed: "Failed Suites" on Vitest, "Test suite failed to run" on Jest, a load error on Playwright; no scenario of it runs).

**Meaning.** A feature reached a declaration of the run on a host where no process is the whole run. A run is everything one command runs: every feature file it selected, in however many processes. `run` scope and `BeforeRun` / `AfterRun` mean once for that, so only a host where one process is the whole run can honour them, and today that is the standalone runtime (`autometa run --standalone`): one process is the whole run, and with `--workers` above `1` the command's own process [runs the hooks and builds the fixtures](../../how-to/running/share-set-up-data.md) for its workers, so nothing is refused there. Vitest, Jest and Playwright run each test file apart from the others, often in several processes, so they would have run the fixture or the hook once per file under a name that says once per run. The feature fails when it is loaded, before any scenario, rather than when the declaration is first read or run, so the error does not depend on which step ran first.

Three things are declarations of the run, and one error names all of them that reach the feature:

- a `run`-scoped fixture in the view of a node on the feature's chain, or of a node that owns a step or hook the feature sees, declared with `fixture(..., { scope: "run" })`, `override(..., { scope: "run" })` or `packageFixture(..., { scope: "run" })`;
- a `BeforeRun` hook among the feature's hooks, whatever its `tags`;
- an `AfterRun` hook among the feature's hooks, whatever its `tags`.

Nothing is lost by the refusal on those hosts: `worker`, `BeforeAll` and `AfterAll` are never refused. What they last for is the host's worker: one test file on Vitest and Jest, the worker process on Playwright ([Scopes on each host](../api/suite-tree-api.md#scopes-on-each-host)).

**Emitted by.** `@autometa/suite-tree` (`runNotWhole` in `packages/suite-tree/src/errors.ts`, called by `createTreeEnvironment` in `packages/suite-tree/src/executor.ts` before it registers anything), when a feature is loaded on a host that says `wholeRun: false` through the `host` option of `featureEntry` (`@autometa/project`). The Vitest, Jest and Playwright adapters say it. The standalone runtime says `wholeRun: true`; a worker of it says `wholeRun: false` and gives `run`, its way to the command's process, so nothing is refused. A caller that leaves `host` out is its own run, so nothing is refused.

**Message.**

```text
AM2534: The feature "src/features/one.feature" runs on Vitest, where no process is the whole run, and it is reached by 3 declarations of the run:
  - the run-scoped fixture "seed" of "root"
  - BeforeRun of "root" (src/suite.ts:27)
  - AfterRun of "root" (src/suite.ts:28)
A run is everything one command runs, and on Vitest no one process is sure to run all of it, so nothing here would happen once per run. Use the worker ({ scope: "worker" }, BeforeAll, AfterAll): it is what Vitest keeps, for one test file. For something that must happen once for every file (start a service, seed a database), use Vitest's own global setup and hand what it made to the suite through env.
```

A hook that has a name shows it (`BeforeRun "licence" of "root" (src/suite.ts:27)`), and each hook shows the line where it was written. The last words of the second sentence are the host's own: a worker is "one test file" on Vitest and Jest and "one worker process" on Playwright (`FeatureHost.worker`), so a Playwright suite reads "on Playwright no one process is sure to run all of it" and "it is what Playwright keeps, for one worker process".

**Triggered by.**

```ts
// src/suite.ts, run with Vitest, Jest or Playwright
export const root = defineSuite({
  fixtures({ fixture }) {
    return { seed: fixture(() => loadSeedData(), { scope: "run" }) };   // AM2534
  },
});
export const { BeforeRun, AfterRun } = root;

BeforeRun(() => startServices());                                        // AM2534
AfterRun(() => stopServices());                                          // AM2534
```

**Fix.** Use the worker, which is what the run was on these hosts: `{ scope: "worker" }`, `BeforeAll` and `AfterAll`. On the standalone runtime that is still once, and on the others once per test file.

```ts
export const root = defineSuite({
  fixtures({ fixture }) {
    return { seed: fixture(() => loadSeedData(), { scope: "worker" }) };
  },
});
export const { BeforeAll, AfterAll } = root;

BeforeAll(() => startServices());
AfterAll(() => stopServices());
```

For something that must happen once for every file (starting a service, seeding a database), use the host's own global setup: Vitest's `globalSetup`, Jest's `globalSetup` and `globalTeardown`, Playwright's `globalSetup`. It runs once in the host's main process, before any worker, and its teardown runs after the last one, also when a scenario failed. Set what the suite needs (a URL, an id, a token) in `process.env` there: env set in the global setup reaches every worker, while a module variable or `globalThis` does not. [Start the services a run needs](../../how-to/running/services-for-a-run.md) builds a fixture that reads its URLs from env and starts nothing when they are set.

### `AM2535` {#am2535}

**Status:** emitted. **Severity:** error. **Exit code:** 1 (it is the fixture's failure: every scenario that reads the fixture fails with it, as with any fixture that cannot be created).

**Meaning.** A `run`-scoped fixture returned something that is not data. A run fixture's value is made once, for the whole run, and handed to everything that reads it, in the process that made it and in every worker. It can therefore hold only **data**: strings, numbers, booleans, `bigint`, `null`, `undefined`, `Date`, `Uint8Array`, arrays, and plain objects of these (an object with no prototype, such as a regular expression's `groups`, is a plain object and arrives with none). Refused: a function, a symbol or a symbol key, an object that contains itself, a getter or setter, a `Proxy`, and an instance of a class, which is anything whose prototype is not `Object.prototype`: a client, a connection, a `Map`, a `Set`, a promise, an `Error`.

A value is also refused when a copy to a worker would drop or change part of it, so that it is the same with one worker and with several: a non-enumerable property; a `Uint8Array` that is sealed or not extensible; and a `Uint8Array` that does not own its whole buffer (a `subarray`), or whose buffer is shared or resizable. Copy bytes with `slice()`. A `Date` is accepted however it was left, since every one is frozen. The error names the path of the first member it found that is not data, for example `cafe.client is a CafeClient (a class instance)`.

The rule is about the scope and not about how many workers a run has, so a suite never passes with one worker and fails with four. It is checked when the factory finishes, before anyone reads the value, on every host. What the factory opened with `cleanup.add(...)` is still closed when the run ends, so a service the factory started before it returned the wrong thing is stopped. The value that passes is frozen, deeply, and the [reference](../api/suite-tree-api.md#a-run-fixtures-value-is-data) says what that means.

The compiler sees most of this before a run: `fixture`, `override` and `packageFixture` with `scope: "run"` check the type of the factory's result, so a function member, a class with methods, a `Map`, a `Set`, a promise or a symbol is a compile error at the factory. A class that has fields and no methods looks like a plain object to the compiler, so only this run-time check catches it.

**Emitted by.** `@autometa/suite-tree` (`runValueNotData` in `packages/suite-tree/src/errors.ts`, called where a fixture's factory is settled in `packages/suite-tree/src/fixture-scopes.ts`, with the walk in `packages/suite-tree/src/run-data.ts`).

**Message.**

```text
AM2535: The run fixture "cafe" of "root" returned something that is not data:
  cafe.client is a CafeClient (a class instance).
A run fixture's value is copied to every worker, so it can hold only data: strings, numbers, booleans, dates, bytes, arrays and plain objects. Return what a worker needs to build the object (an address, a token, ids) and build the object in a { scope: "worker" } fixture from it. Keep what only the run's teardown needs in the factory and end it with cleanup.add(...).
See https://bendat.github.io/autometa/docs/reference/error-codes#am2535
```

The second line names the member and what it is: `cafe.stop is a function`, `cafe.byId is a Map (a class instance)`, `cafe.pages[1].open is a function`, `cafe.url is a getter or setter`, `cafe.self refers back to an object above it`, `cafe has a symbol key`.

**Triggered by.**

```ts
// src/suite.ts
export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      cafe: fixture(
        async ({ cleanup }) => {
          const server = await startCafe();
          cleanup.add("stop the café", () => server.stop());
          return { url: server.url, client: new CafeClient(server.url) };   // AM2535: cafe.client is a CafeClient
        },
        { scope: "run" }
      ),
    };
  },
});
```

**Fix.** Return what a worker needs to build the object, and build the object in a `worker` fixture that reads it. What only the teardown needs stays in the factory's closure, and `cleanup.add` ends it.

```ts
export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      // Data: the same value in every worker, frozen.
      cafe: fixture(
        async ({ cleanup }) => {
          const server = await startCafe();
          cleanup.add("stop the café", () => server.stop());   // the server handle stays here
          return { url: server.url, token: server.adminToken };
        },
        { scope: "run" }
      ),
      // Live: one per worker, built from the data.
      client: fixture(({ app }) => new CafeClient(app.cafe.url), { scope: "worker" }),
    };
  },
});
```

## AM31xx: events and listeners

### `AM2536` {#am2536}

**Status:** emitted. **Severity:** error. **Exit code:** 1 (it is the step's or fixture's failure, as with any error a step throws).

**Meaning.** `unique.int()` has no integer left to give. A run's integers are one circle of 2,147,483,647 values, split into 4,096 stretches of 524,287 for the run's workers, so that no two workers of one run can be given the same one. This code is raised when a worker has used every integer of its stretch, or when its number is beyond the last stretch (the run has more than 4,096 workers, or, on Vitest, more than 4,096 test files, because Vitest numbers its contexts by test file). [Unique test data](../../how-to/steps-and-data/unique-test-data.md) says what is guaranteed and why a number has to run out.

**Emitted by.** `@autometa/suite-tree` (`intFor` in `packages/suite-tree/src/unique-values.ts`, through `unique.int()`).

**Message.**

```text
AM2536: Worker 3 has used all 524287 integers of its range: unique.int() was called more than that in one run, in one worker. Use unique.id(), which does not run out, or call unique.int() less.
```

or, for a worker number past the last stretch:

```text
AM2536: unique.int() has no range for worker 4096: a run's integers are split between 4096 workers, numbered from 0. Use unique.id(), which has no such limit, for what does not need to be a number.
```

**Triggered by.** Calling `unique.int()` more than 524,287 times in one worker process of one run, or calling it in a run of more than 4,096 workers.

**Fix.** Use `unique.id()` where the value need not be a number: it has no limit, and it carries the run's id. Where the value must be an integer, call `unique.int()` less (name it, so a scenario makes one value however often it reads it), or run with fewer workers.

### `AM2537` {#am2537}

**Status:** emitted. **Severity:** error. **Exit code:** 2 (a usage error: nothing started).

**Meaning.** A run id or a worker number could not be used. The run's id (`run.id` in a suite) is made by Autometa, or taken from `AUTOMETA_RUN_ID` when you set it: 8 to 32 lower-case letters and digits, so that it is safe in a URL, a file name and a database key. A worker number (`run.worker`) taken from `AUTOMETA_WORKER` is a whole number, 0 or more. Anything else is refused before the run starts, rather than written into data a run leaves behind.

**Emitted by.** `@autometa/env` (`runIdentity`, `setRunIdentity` and `shareRunId` in `packages/env/src/run-identity.ts`), called by `autometa run` before it plans anything, and by the Vitest plugin and the Playwright loader when they start their workers.

**Message.**

```text
AM2537: AUTOMETA_RUN_ID is "Not A Run Id", which is not a run id. A run id is 8 to 32 lower-case letters and digits, such as 1zk3q8w0m4d7x.
```

**Triggered by.**

```sh
AUTOMETA_RUN_ID="Not A Run Id" pnpm exec autometa run     # AM2537
AUTOMETA_WORKER=first pnpm exec autometa run              # AM2537
```

**Fix.** Leave `AUTOMETA_RUN_ID` unset (Autometa makes one), or set it to 8 to 32 lower-case letters and digits, such as your CI system's build number lower-cased and stripped of punctuation. Set it only to name a run on purpose: two runs that share an id can make the same `unique.id()` values.

### `AM2538` {#am2538}

**Status:** emitted. **Severity:** error. **Exit code:** the runner's (the scenario fails).

**Meaning.** On Playwright, `world.page` or `world.context` was read in a scenario whose node does not list it in `playwright`, and no node above it does. `page` gives both, so `world.context` is refused only where neither is listed. Playwright sets a test's fixtures up before the test starts, so a node says which its scenarios need ([On Playwright](../api/suite-tree-api.md#on-playwright)).

**Emitted by.** `@autometa/suite-tree` (`playwrightUndeclared` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`.

**Message.**

```text
AM2538: world.page was read in a scenario of "board", which does not declare it. Playwright sets a scenario's fixtures up before it starts, so a node says which it needs: add playwright: ["page"] to the definition of "board" (or of a node above it).
```

**Triggered by.**

```ts title="src/groups/board/node.ts"
export const board = root.group("board"); // no `playwright: ["page"]`

board.When("the board is opened", async ({ page }) => {
  await page.goto("/board"); // AM2538
});
```

**Fix.** Add the line the message gives. It is the node of the scenario's feature that counts, so for a hook or a step written higher up, declare it on that feature's node or one above.

### `AM2539` {#am2539}

**Status:** emitted. **Severity:** error. **Exit code:** the runner's (the scenario fails).

**Meaning.** `world.page`, `world.context`, `world.request` or `world.browserName` was read on a runner other than Playwright. They are Playwright's fixtures, and no other runner has them.

**Emitted by.** `@autometa/suite-tree` (`playwrightOnly` in `packages/suite-tree/src/errors.ts`), as a `SuiteTreeError` with `code`.

**Message.**

```text
AM2539: world.page is one of Playwright's fixtures (page, context, request, browserName), which exist on Playwright only, and this scenario runs on another host. Run it with Playwright, or give its node a "requires" so other hosts skip it.
```

**Triggered by.**

```sh
pnpm exec autometa run --standalone   # a scenario whose step reads `page`
```

**Fix.** Run the scenario with Playwright, or give its node a [`requires`](../api/suite-tree-api.md#requires) on a key that only the Playwright config sets, so the other runners skip it.

### `AM2540` {#am2540}

**Status:** emitted. **Severity:** warning. **Exit code:** unchanged (a warning never changes it).

**Meaning.** A run with workers built a `run` fixture whose value is larger than 8 MB once encoded. The value is made once, in the command's process, and copied into every worker that reads it, so a large one costs its size once for each worker, in memory and in the time the first read takes. The run goes on with the whole value. One process has nothing to copy, so it does not warn.

**Emitted by.** `@autometa/cli` (`packages/cli/src/runtime/workers/run-scope.ts`), once for each such fixture, when the first worker asks for it.

**Message.**

```text
AM2540 warning: The run fixture "catalogue" of "root" is 9.0 MB once encoded, and is copied into every worker. Return what a worker needs to build or fetch the rest (an address, a path, ids).
```

**Triggered by.**

```ts
catalogue: fixture(() => readFileSync("catalogue.json", "utf8"), { scope: "run" })   // a 12 MB file
```

**Fix.** Return where the data is (a path, a URL, ids) and read it where it is used, in a `worker` fixture, which each worker builds for itself.

### `AM2541` {#am2541}

**Status:** emitted. **Severity:** warning. **Exit code:** unchanged (a warning never changes it).

**Meaning.** A parameter type's `regexp` has the `s` or `v` flag. A step expression is one `RegExp` joined from its parameter types' patterns, so the flag is ignored: the type matches as if it were not there. Autometa 2.0 will refuse it. The warning is given once per type in a process.

**Emitted by.** `@autometa/cucumber-expressions`, as a Node process warning of type `AutometaParameterTypeWarning` with `code` `AM2541`, when the type is defined.

**Message.**

```text
AM2541: parameter type "note": the regexp /.+/s has the flag "s", which is ignored in a step expression and will be refused in 2.0. Remove the flag.
```

**Triggered by.**

```ts title="src/parameter-types.ts"
import { defineParameterType } from "@autometa/autometa";

export const note = defineParameterType({ name: "note", regexp: /.+/s, transformer: (text: string) => text });
```

**Fix.** Remove the flag. A pattern that relied on `.` matching a line break can use `[\s\S]`.

### `AM2542` {#am2542}

**Status:** emitted. **Severity:** error. **Exit code:** 3 (a load error).

**Meaning.** A step expression cannot use a parameter type's pattern. Either the expression is compiled with `u`, because one of its types has that flag, and another pattern in it is not valid with `u` or would mean something else; or a parameter type made with `createParameterTypes` has a flag that cannot apply to part of an expression (`g`, `i`, `m` or `y`; in a suite tree that refusal is [AM2502](#am2502)).

**Emitted by.** `@autometa/cucumber-expressions`, when the type is defined (a flag) or the expression is compiled (a clash). A test plan adds the step, the feature and its line.

**Message.**

```text
AM2542: Step expression "{odd} in {city}" is matched with the u flag, which {city} needs, and the pattern of parameter type "odd" is not valid with the u flag. (matching the step "Given a-b in Zürich" of feature "Cities", features/city.feature:4)
```

**Triggered by.**

```ts title="src/parameter-types.ts"
import { defineParameterType } from "@autometa/autometa";

export const city = defineParameterType({ name: "city", regexp: /\p{L}+/u, transformer: (text: string) => text });
export const odd = defineParameterType({ name: "odd", regexp: /a\-b/, transformer: (text: string) => text });
```

with a step `Given("{odd} in {city}", ...)`.

**Fix.** Remove the needless escape from the pattern that is named, or add `u` to it. For a flag, remove it.

### `AM3101` {#am3101}

**Status:** emitted. **Severity:** warning (a Node warning, once per listener). **Exit code:** 0 (warnings never change it). It replaces `AUTOMETA_LISTENER_FAILED`.

**Meaning.** A test listener threw or rejected while handling an event. The error is isolated: the hook or test that emitted the event does not fail, the other listeners still run, and the failure is also published as an `error` event.

**Emitted by.** `@autometa/events` (`packages/events/src/dispatcher.ts`, `LISTENER_FAILED_WARNING_CODE`).

**Message.**

```text
(node:1234) [AM3101] Warning: Listener testrail threw while handling "scenario.completed" in scenario "Checkout" of feature "Cart" (features/cart.feature): connect ECONNREFUSED. The error was isolated and the run continues; further errors from this listener are not warned about again. Register it with { strict: true } to fail the run instead.
```

**Triggered by.**

```ts
registerTestListener({
  onScenarioCompleted() {
    throw new Error("boom");
  },
});
```

**Fix.** Fix the listener. To make its errors fail the run, register it with `{ strict: true }`. Give it a `name` to identify it in the warning.

### `AM3102` {#am3102}

**Status:** emitted. **Severity:** warning. **Exit code:** 0 (warnings never change it). It replaces `AUTOMETA_SKIPPED_EVENTS_FAILED`.

**Meaning.** The events of a feature in which no scenario runs could not be delivered (for example a listener's `strict` error). The feature is skipped as before; only the events are lost.

**Emitted by.** `@autometa/executor` (`packages/executor/src/skipped-events.ts`, `SKIPPED_EVENTS_FAILED_CODE`).

**Message.**

```text
(node:1234) [AM3102] Warning: Could not deliver the events of feature "Cart" (features/cart.feature), which has no scenario that runs: boom
```

**Triggered by.** Skip every scenario of a feature (for example `--tags "@nothing"`) while a `{ strict: true }` listener throws on the feature events.

**Fix.** Fix the listener that threw; the message ends with its error.

### `AM3103` {#am3103}

**Status:** emitted. **Severity:** warning (a Node warning). **Exit code:** 0 (warnings never change it). It replaces `AUTOMETA_COLLECTION_REPORT_FAILED`.

**Meaning.** The standalone runtime reports each feature while features are collected. A callback registered with `onCollected` rejected or threw. The run continues; the events of that feature may be missing.

**Emitted by.** `@autometa/cli` (`packages/cli/src/runtime/cli-runtime.ts`, `COLLECTION_REPORT_FAILED_CODE`). The CLI exports the constant.

**Message.**

```text
(node:1234) [AM3103] Warning: The report of feature "Cart" (features/cart.feature) failed while features were collected: boom. The run continues, but the events of that feature may be missing.
```

**Triggered by.** A callback passed to the runtime's `onCollected` that throws or rejects while a feature is collected (for example a listener that cannot reach its server), in a `--standalone` run.

**Fix.** Fix the callback; the message ends with its error. Re-run to get the events of the named feature.

### `AM3104` {#am3104}

**Status:** emitted. **Severity:** warning. **Exit code:** 0 (warnings never change it).

**Meaning.** `--format messages` was given, and the run cannot write the file or will not write it. The run itself carries on. The message says which case it is: the runner is a native one (Vitest, Jest or Playwright), which does not write the stream yet; the run is a dry run, which runs no scenarios; the file cannot be opened (for example a folder in the path is a file, or the folder is read-only); a feature file could not be read, so its scenarios are written without a source or Gherkin document; or the file could not be finished, so it may be missing its last messages.

**Emitted by.** `@autometa/cli` (`packages/cli/src/utils/messages-output.ts`, `warnMessagesOutput`).

**Message.**

```text
AM3104 warning: --format messages writes nothing under the "vitest" runner, so "reports/run.ndjson" was not written. Add --standalone to run with the built-in runtime.
AM3104 warning: --format messages writes nothing in a dry run, so "reports/run.ndjson" was not written.
AM3104 warning: Could not write "/repo/reports/run.ndjson": EACCES: permission denied, mkdir '/repo/reports'. The run continues without a messages file.
AM3104 warning: AM3105: Could not read the feature file "features/ordering.feature"; its scenarios are written without a source or Gherkin document.
```

**Triggered by.**

```bash
pnpm exec autometa run --format messages            # the project's runner is vitest
pnpm exec autometa run --standalone --dry-run --format messages
```

**Fix.** Add `--standalone`, drop `--dry-run`, or choose a path the process can write.

### `AM3105` {#am3105}

**Status:** emitted. **Severity:** warning (passed to the writer's `onWarning`; the CLI prints it after `AM3104`). **Exit code:** 0 (warnings never change it). It replaces `AUTOMETA_MESSAGES_FEATURE_UNREADABLE`.

**Meaning.** The Messages writer could not read a feature file, so it could not parse it. The scenarios of that file are still written, each with a pickle built from the run's events, but without the `source` and `gherkinDocument` messages. The run continues.

**Emitted by.** `@autometa/messages` (`packages/messages/src/mapper.ts`, `FEATURE_UNREADABLE_WARNING_CODE`). The package exports the constant, so a caller can recognise the warning without matching its wording.

**Message.**

```text
AM3105: Could not read the feature file "features/ordering.feature"; its scenarios are written without a source or Gherkin document.
```

**Triggered by.** A `readSource` callback that returns `undefined` for a feature file: the file was deleted or moved during the run, or the path is outside what the callback can read.

**Fix.** Check that the feature file exists at the path in the message and is readable. Re-run to get the source and Gherkin document in the stream.

### `AM3106` {#am3106}

**Status:** emitted. **Severity:** warning (passed to the writer's `onWarning`, or a Node warning when none is given; the CLI prints it after `AM3104`). **Exit code:** 0 (warnings never change it). It replaces `AUTOMETA_MESSAGES_FINISH_FAILED`.

**Meaning.** The Messages writer could not write the end of the stream (`testRunFinished`) or could not close its sink, or, in a run with workers, could not write what a worker sent (once, then the file takes nothing more from the workers). The run is not affected, and the sink is still closed. The file may be missing its last messages, or the scenarios from the failed write on. The message names the file when the sink writes one.

**Emitted by.** `@autometa/messages` (`packages/messages/src/formatter.ts`, `FINISH_FAILED_WARNING_CODE`). The package exports the constant.

**Message.**

```text
AM3106: Could not write the end of the Messages stream "reports/run.ndjson": ENOSPC: no space left on device. The file may be missing its last messages.
```

**Triggered by.** A full disk, a revoked permission or a removed folder while the last messages are written or the file is closed.

**Fix.** Free the space or fix the permission named in the message, then re-run. Treat the named file as incomplete until you do.

### `AM3107` {#am3107}

**Status:** emitted. **Severity:** warning (a Node warning). **Exit code:** 0 (warnings never change it).

**Meaning.** A scenario attempt timed out and was retried, but the attempt had not finished cleaning up when the next one was due. A timed-out attempt cannot be stopped: its step keeps running. Before it starts the next attempt, Autometa waits for the abandoned one to finish its step, run its After Scenario hooks and dispose its world, for at most one more `test.timeout`. This warning says that wait ran out, so the next attempt started while the old one was still running. The old attempt starts no further step and reports nothing, but a step that never settles keeps whatever it holds.

**Emitted by.** `@autometa/executor` (`packages/executor/src/attempt-cleanup.ts`, `ATTEMPT_CLEANUP_LATE_CODE`).

**Message.** The message is fixed. The scenario and the attempt are in the warning's detail.

```text
(node:1234) [AM3107] Warning: An attempt that timed out did not finish cleaning up within one more timeout, so the next attempt starts anyway
Scenario "a scenario that fails now and then", attempt 1
```

**Triggered by.** A step or After Scenario hook that never settles (a request with no timeout, a lock that is never released) in a scenario that has `test.retries`.

**Fix.** Give the work that never settles its own deadline, so the abandoned attempt can finish and clean up. A scenario that cannot clean up in time is better fixed than retried.

## AM32xx: decorators and DTOs

### `AM3201` {#am3201}

**Status:** retired. **Severity:** error (when it was emitted).

**Meaning.** A DTO default decorator was put on something other than a public instance field: a static field, a `#private` field, a method or an accessor. It was a `DtoDecoratorError`. **Retired:** the builder of 1.0 has no decorators (`Builder.of<T>(defaults)` takes its defaults as data), so nothing throws it.

**Emitted by.** Nothing. `@autometa/dto-builder` emitted it from its field decorators until they were removed.

**Message.**

```text
AM3201: DTO default decorators cannot decorate static field "count". Builders only set public instance properties.
```

**Triggered by.** Nothing in a current release.

**Fix.** Move the defaults out of the class and into `Builder.of<T>(defaults)`; see [Migrating from the RC builder](../../migrating/from-autometa-v0.md#the-builder-of-10).

### `AM3202` {#am3202}

**Status:** retired. **Severity:** error (when it was emitted).

**Meaning.** A standard decorator ran without `context.metadata`, so the default could not be recorded. It was a `DtoDecoratorError`. **Retired** with the decorators: the builder of 1.0 reads no decorator metadata, and importing `@autometa/dto-builder` no longer defines `Symbol.metadata`.

**Emitted by.** Nothing. `@autometa/dto-builder` emitted it from its field decorators until they were removed.

**Message.**

```text
AM3202: DTO default decorators need decorator metadata (context.metadata) to record "name". Use TypeScript 5.2+ or an esbuild/SWC version that supports standard decorator metadata.
```

**Triggered by.** Nothing in a current release.

**Fix.** Move the defaults out of the class and into `Builder.of<T>(defaults)`; see [Migrating from the RC builder](../../migrating/from-autometa-v0.md#the-builder-of-10).

### `AM3203` {#am3203}

**Status:** emitted. **Severity:** error (a `DiagnosticError`; `error.code` is `AM3203`). **Exit code:** `3` when `Builder.of` runs while a project file loads, which is where it usually runs (reported under this code, not [AM1109](#am1109): see [a diagnostic thrown while a file loads](#a-diagnostic-thrown-while-a-file-loads)), `1` when it fails a step.

**Meaning.** The defaults given to `Builder.of<T>(defaults)` hold a value that is not [plain data](../api/dto-builder.md#plain-data-only): a function, a symbol, a `SharedArrayBuffer` (or a typed array or `DataView` over one, which a copy would still share), an object `structuredClone` cannot copy (a `Promise`, a `WeakMap`), or a container that holds one, at any depth (a `Map` key or value, a `Set` member, an `Error`'s `cause`). A builder holds plain data, so it cannot take the value. The compiler already refuses a `T` with a function-valued field wherever `T` is known, so this is what a function-valued field says when it could not be seen: a `Row` type parameter in a [generic shape](../api/dto-builder.md#a-generic-shape-is-a-function), or a cast.

**Emitted by.** `@autometa/dto-builder` (`packages/dto-builder/src/builder.ts`, `of`).

**Message.**

```text
AM3203: The defaults of Builder.of hold plain data only, and field "after.onDone" cannot be copied (a function is not plain data). Build the data, then pass it to your class.
```

The field named is the path from the defaults to the value (`after.onDone`; a `Map` entry reads `.get(key)`, a `Set` member `.item`, an `Error`'s cause `.cause`).

**Triggered by.**

```ts
function changeOf<Row extends object>(row: Row) {
  return Builder.of<{ op: "c" | "d"; after: Row }>({ op: "c", after: row });
}

changeOf({ id: 1, onDone: () => undefined }); // the row holds a function
```

**Fix.** Build the data, then pass it to your class: keep the function out of the row and call it from the step. A builder's defaults are data.

### `AM3204` {#am3204}

**Status:** emitted. **Severity:** error (a `DiagnosticError`; `error.code` is `AM3204`). **Exit code:** `1` (the step or hook that built the value fails).

**Meaning.** A builder was given, or made, a value that is not [plain data](../api/dto-builder.md#plain-data-only): a function, a symbol, a `SharedArrayBuffer` (or a typed array or `DataView` over one, which a copy would still share), an object `structuredClone` cannot copy, or a container that holds one at any depth, an `Error`'s `cause` included. The value arrived in the seed (`new OrderBuilder({ ... })`), an override (`with`), a supplier's result, or a change made in `edit`. The check names the path.

**Emitted by.** `@autometa/dto-builder` (`packages/dto-builder/src/builder.ts`, `copy`).

**Message.**

```text
AM3204: A builder holds plain data only, and field "note" cannot be copied (a symbol is not plain data). Build the data, then pass it to your class.
```

**Triggered by.**

```ts
new OrderBuilder().with({ note: () => "late" } as never);          // a function in an override
new OrderBuilder().edit((order) => {
  (order as { note: unknown }).note = Symbol("x");                  // a symbol in an edit
});
```

**Fix.** Put plain data in the builder. A function belongs to the step or to your class, which takes `build()`'s result.

### `AM3205` {#am3205}

**Status:** emitted. **Severity:** error (a `DiagnosticError`; `error.code` is `AM3205`). **Exit code:** `1` (the step or hook that called `with` or `edit` fails).

**Meaning.** A subclass of a builder declares an instance field. `with` and `edit` build a new instance from the data alone, so a field would be lost, and the compiler cannot forbid it. The error is raised by the first `with` or `edit` on the builder, and names the field.

**Emitted by.** `@autometa/dto-builder` (`packages/dto-builder/src/builder.ts`, `assertNoFields`).

**Message.**

```text
AM3205: OrderBuilder declares instance field "label". A Builder subclass declares methods only: its state is the DTO, and with() and edit() build a new instance from the DTO alone, so a field would be lost.
```

**Triggered by.**

```ts
class OrderBuilder extends Builder.of<Order>({ /* ... */ }) {
  readonly label = "rush"; // a field
}

new OrderBuilder().with({ customer: "Grace" });
```

**Fix.** Declare methods only. Put the value in the data (a field of `T`), or in a method that returns it.

### `AM3206` {#am3206}

**Status:** emitted. **Severity:** error (a `DiagnosticError`; `error.code` is `AM3206`). **Exit code:** `1` (the step or hook that called `with` or `edit` fails).

**Meaning.** A subclass of a builder has a constructor that does not pass its argument to `super`. `with` and `edit` make the builder they return by constructing the class with the new state in place of the seed, so a constructor that drops its argument builds a builder from the defaults instead, and the state would be lost. The error is raised by the first `with` or `edit` on the builder.

**Emitted by.** `@autometa/dto-builder` (`packages/dto-builder/src/builder.ts`, `adopt`).

**Message.**

```text
AM3206: OrderBuilder's constructor did not pass its argument to super(...). with() and edit() make a builder by constructing the class with its new state in place of the seed, so a constructor must forward its argument: constructor(seed?) { super(seed); }.
```

**Triggered by.**

```ts
class OrderBuilder extends Builder.of<Order>({ /* ... */ }) {
  constructor() {
    super(); // the argument is not forwarded
  }
}

new OrderBuilder().with({ customer: "Grace" });
```

**Fix.** Forward the argument: `constructor(seed?: Partial<Order>) { super(seed); }`. Better, leave the constructor out: a builder constructor runs once for each builder `with` and `edit` make, so it should have no side effects.

### `AM3207` {#am3207}

**Status:** emitted. **Severity:** error (a `DiagnosticError`; `error.code` is `AM3207`). **Exit code:** `1` (the support file or step that called `Builder.of` fails).

**Meaning.** The defaults given to `Builder.of` are not one plain object. A builder builds one record, so an array, a function, a primitive, `null` or an instance of a class is refused. The compiler refuses an array, a tuple, a function or a primitive wherever `T` is known, so this is what a cast or an untyped caller meets. Before this check an array became `{ "0": 1, "1": 2 }`.

**Emitted by.** `@autometa/dto-builder` (`packages/dto-builder/src/builder.ts`, `Builder.of`).

**Message.**

```text
AM3207: Builder.of builds one object, and its defaults are an array. A builder holds one plain object (a record); for a list, make an array of builders or a factory function that returns the list.
```

**Triggered by.**

```ts
Builder.of([1, 2] as never);
```

**Fix.** Declare one object. For a list, make one builder per element, or a function that returns the list: `[1, 2, 3].map((qty) => new Line().with({ qty }).build())`.

## AM33xx: step data conversion

### `AM3301` {#am3301}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM3301`). **Exit code:** 1 (the step fails).

**Meaning.** A parameter type's transformer threw while converting a cell. The message names the cell.

**Emitted by.** `@autometa/gherkin` (code in `packages/gherkin/src/step-data/errors.ts:30`; raised at `packages/gherkin/src/step-data/resolve-table.ts:373`), when the step runs, before its handler.

**Message.**

```text
AM3301: Cell 'M' in column 'size' (row 1): the {drinkSize} transformer failed: unsupported size
```

**Triggered by.**

```ts
{ name: "drinkSize", pattern: /S|M|L/, transform: () => { throw new Error("unsupported size"); } }
```

**Fix.** Fix the transformer, or the cell it cannot convert.

### `AM3302` {#am3302}

**Status:** emitted. **Severity:** error (a `StepDataError`, `error.code` is `AM3302`). **Exit code:** 1 (the step fails).

**Meaning.** The converter of a registered table or doc-string type (`defineTableType`, a doc-string type) threw. The message names the type and, for tables, the row.

**Emitted by.** `@autometa/gherkin` (code in `packages/gherkin/src/step-data/errors.ts:32`; raised at `packages/gherkin/src/step-data/resolve-table.ts:121`, `:140`, `:157` (tables) and `packages/gherkin/src/step-data/doc-string.ts:342` (doc strings)), when the step runs, before its handler.

**Message.**

```text
AM3302: The table type 'strict' failed to convert row 1: at most 3 shots
```

**Triggered by.**

```ts
const strict = defineTableType({ name: "strict", row: () => { throw new Error("at most 3 shots"); } });
```

**Fix.** Fix the converter, or the row it rejects.

### `AM3303` {#am3303}

**Status:** emitted. **Severity:** error.

**Meaning.** A `DataTable` accessor was used wrongly inside a step handler: an index below 0, a fraction, or past the last row or column (`row`, `column`, `cell`, `hashesBy`), a `subTable` range that is outside the table or backwards, a header name the table does not have or has twice, or `rowsHash()` on a table that is not two columns wide. Row 0 is the header. It is a `StepDataError` with `code: "AM3303"`, so the step fails with the message below.

**Emitted by.** `DataTable` in `@autometa/gherkin` (`packages/gherkin/src/tables/data-table.ts`). See the [data tables reference](../api/data-tables.md).

**Message.**

```text
AM3303: cell(5, 0) is outside the table: it has 4 rows (0–3; row 0 is the header) and 3 columns (0–2).
```

```text
AM3303: rowsHash() needs a table whose rows all have exactly two columns (a key and a value): row 0 has 3.
```

**Triggered by.**

```gherkin
Given the drinks are
  | drink      | size | shots |
  | Flat White | M    | 2     |
  | Latte      | L    | 1     |
  | Mocha      | S    | 1     |
```

```ts
table.cell(5, 0);   // the table has 4 rows (0–3)
table.rowsHash();   // the table has 3 columns
```

**Fix.** Use an index inside the range the message gives, remembering that row 0 is the header. To read the data rows without counting, use `table.hashes()[i]`. Use `rowsHash()` only on a two-column key/value table.

## AM34xx: reports

### `AM3401` {#am3401}

**Status:** emitted. **Severity:** error (a `ReportError`, a `DiagnosticError`). **Exit code:** 2 for the `autometa-report` command.

**Meaning.** The run file the report was asked to read is not there, cannot be read, or is not a Cucumber Messages file: a line of it is not a JSON object, or, when it is one of several files, it has neither a `meta` nor a `testRunStarted` message. Nothing is written.

**Emitted by.** `@autometa/report` (`packages/report/src/build.ts`). See the [report reference](./report.md).

**Message.**

```text
AM3401: Cannot read the run at "reports/run.ndjson": ENOENT: no such file or directory, open '/work/reports/run.ndjson'
```

**Triggered by.**

```bash
autometa-report reports/run.ndjson   # the file was never written, or the run used another --format
```

**Fix.** Write the run first: `autometa run --standalone --format messages:reports/run.ndjson`. The file must be the NDJSON stream itself, one envelope a line. If the run crashed before the file was closed, run it again.

### `AM3402` {#am3402}

**Status:** emitted. **Severity:** error (a `ReportError`, a `DiagnosticError`). **Exit code:** 2 for the `autometa-report` command.

**Meaning.** The report's app, the HTML that the run is put into, was not found next to the package's code, or has no place for the data. The install is partial or broken.

**Emitted by.** `@autometa/report` (`packages/report/src/build.ts`).

**Message.**

```text
AM3402: The report app was not found (looked for node_modules/@autometa/report/dist/app/index.html). Reinstall @autometa/report, or run "pnpm --filter @autometa/report run build" in the workspace.
```

**Triggered by.** Calling `buildReport` from a checkout of the repository where the package has not been built, or from an install whose `dist/app` folder was removed.

**Fix.** Reinstall the package. In the Autometa workspace, build it: `pnpm --filter @autometa/report run build`.

### `AM3403` {#am3403}

**Status:** emitted. **Severity:** error (a `ReportError`, a `DiagnosticError`). **Exit code:** 2 for the `autometa-report` command.

**Meaning.** The project file given with `--project` (or `project:` to `buildReport`) cannot be read, is not JSON, or is neither of the two documents the report understands: a run manifest (`autometa.project/v1`, which has `nodes`) and the output of `autometa list --json --groups --modules --features` (`autometa.list/v1`). The project file is how the report learns which group and module each feature belongs to, because a Messages stream does not say.

**Emitted by.** `@autometa/report` (`packages/report/src/build.ts`).

**Message.**

```text
AM3403: The project file "project.json" is neither a run manifest (autometa.project/v1, with "nodes") nor the output of autometa list --json --groups --modules --features (autometa.list/v1).
```

**Triggered by.**

```bash
autometa list --json > project.json                  # no --groups, --modules or --features
autometa-report run.ndjson --project project.json
```

**Fix.** Save the whole list: `autometa list --json --groups --modules --features > project.json`. Leave `--project` out to get a report of features only.

### `AM3404` {#am3404}

**Status:** emitted. **Severity:** error (a `ReportError`, a `DiagnosticError`). **Exit code:** 2 for the `autometa-report` command.

**Meaning.** A coverage file given with `--coverage` (or `coverage:` to `buildReport`) cannot be read, is not JSON, or is not a coverage document: it has no numeric `version`, or lacks a field the Coverage tab shows (the spec, the measures, the operations with their statuses). The report only reads what `autometa coverage openapi` wrote and never computes coverage, so nothing is written.

**Emitted by.** `@autometa/report` (`packages/report/src/build.ts`). See [The Coverage tab](./report.md#the-coverage-tab).

**Message.**

```text
AM3404: The coverage file "reports/cafe.coverage.json" is not a coverage document: measures is missing or has the wrong type.
```

**Triggered by.**

```bash
autometa-report reports/run.ndjson --coverage reports/cafe.coverage.md   # the Markdown file, not the JSON
autometa-report reports/run.ndjson --coverage reports/cafe.coverage.json  # the command was never run, or wrote elsewhere
```

**Fix.** Write the document first: `autometa coverage openapi --messages reports/run.ndjson`. Pass the `<spec>.coverage.json` file, not the `.md` next to it. If you passed several files, a word after `--coverage` that is the run file is read as a coverage file: put the run first.

### `AM3405` {#am3405}

**Status:** emitted. **Severity:** error (a `ReportError`, a `DiagnosticError`). **Exit code:** 2 for the `autometa-report` command.

**Meaning.** The coverage file is a coverage document, but of a version this report does not read. The report reads version 1. A reader ignores the fields a later version adds, but it does not guess at a document whose version it does not know.

**Emitted by.** `@autometa/report` (`packages/report/src/build.ts`).

**Message.**

```text
AM3405: The coverage file "reports/cafe.coverage.json" cannot be read: it is version 2, and this report reads version 1. Write it again with the autometa that builds this report.
```

**Triggered by.** A coverage document written by a newer `autometa coverage openapi` than the `@autometa/report` that reads it.

**Fix.** Update `@autometa/report` to the version that goes with the `autometa` that wrote the document, or write the document again with the `autometa` you build the report with.

### `AM3406` {#am3406}

**Status:** emitted. **Severity:** error (a `ReportError`, a `DiagnosticError`). **Exit code:** 2 for the `autometa-report` command.

**Meaning.** The accent given to `--accent`, or as `accent` to `buildReport`, is not one of the report's accents: `indigo`, `blue`, `cyan`, `ink`, `plum`, `magenta` or `orange`. (The same mistake in `reporting.report.accent` in the config is caught when the config loads, with the config's own error, which lists the same names.)

**Emitted by.** `@autometa/report` (`packages/report/src/build.ts`).

**Message.**

```text
AM3406: "teal" is not an accent of the report. Use one of: indigo, blue, cyan, ink, plum, magenta, orange.
```

**Triggered by.**

```bash
autometa-report reports/run.ndjson --accent teal
```

**Fix.** Use one of the seven names, or leave `--accent` out and set `reporting.report.accent` in the config. See [The accent](./report.md#the-accent).

### `AM3407` {#am3407}

**Status:** emitted. **Severity:** error (a `ReportError`, a `DiagnosticError`). **Exit code:** 2 for the `autometa-report` command.

**Meaning.** The history file given with `--history` (or `history:` to `buildReport`) cannot be read or written, or the lock that keeps two builds from writing it at once cannot be taken in time, or a line of it is not a history point: not JSON, not an object, or a point without its `id`, `at`, `durationMs`, `totals` or `scenarios`. A file that is not there yet is not this error: it is an empty history. The report never guesses at a history or reads part of one, and a file it cannot read is not rewritten.

**Emitted by.** `@autometa/report` (`packages/report/src/build.ts`). See [History and trends](./report.md#history-and-trends).

**Message.**

```text
AM3407: The history file "reports/history.jsonl" is not a history (one JSON object a line, each a run): line 3 is not JSON: Unexpected end of JSON input.
```

**Triggered by.**

```bash
autometa-report reports/run.ndjson --history reports/run.ndjson     # the run, not the history
autometa-report reports/run.ndjson --history reports                # a folder
```

A build that appends (`--append`) takes a lock next to the history file (`history.jsonl.lock.1`, `.lock.2`, and so on; the build with the highest number holds it) while it reads, merges and writes, so builds that append at once take turns and none loses its run. If another build still holds the lock after 30 seconds, this is the error, and the message names the lock file that is held. A lock whose process is gone, or that has not been touched for two minutes (a running build touches it as it works), is taken over by the next build, so a build that crashed does not block it.

```text
AM3407: The history file is being written by another build: the lock "reports/history.jsonl.lock.7" was still held after 30 s. Run the builds one after the other, or delete the lock files if no build is running.
```

A history file cut short by a copy that was interrupted, or edited by hand, is the same error. The report writes the file whole (to a temporary file first, then renamed), so a build that is interrupted does not leave half a history.

**Fix.** Pass the history file, the `.jsonl` that `--append` wrote, not the run. Restore it from the CI cache or branch it came from, or delete it to start a new history. For a file you cannot write to, check the folder's permissions. For a lock that is held, wait for the other build, run the builds one after the other, or delete the `.lock.<n>` files when you know that no build is running.

### `AM3408` {#am3408}

**Status:** emitted. **Severity:** error (a `ReportError`, a `DiagnosticError`). **Exit code:** 2 for the `autometa-report` command.

**Meaning.** A line of the history file is a history point of a version this report does not read. Every line carries `"version": 1`, and this report reads version 1. A reader ignores the fields a later version adds, but it does not guess at a point whose version it does not know, and it does not rewrite the file (that would lose the points it could not read).

**Emitted by.** `@autometa/report` (`packages/report/src/build.ts`).

**Message.**

```text
AM3408: The history file "reports/history.jsonl" cannot be read: line 1: it is version 2, and this report reads version 1. Keep that history with the autometa that wrote it, or start a new file.
```

**Triggered by.** A history written by a newer `@autometa/report` than the one that reads it, or a file of lines with no `version` at all.

**Fix.** Update `@autometa/report` to the version that wrote the history, or start a new history by deleting the file (older points are not migrated).

### `AM3409` {#am3409}

**Status:** emitted. **Severity:** error (a `ReportError`, a `DiagnosticError`). **Exit code:** 2 for the `autometa-report` command.

**Meaning.** A history option that cannot be used. `--history-limit` (or `historyLimit`) must be a whole number of runs, 1 or more. `--append` and `--history-limit` apply to a history file, so they need `--history <file>` (`history:`) as well.

**Emitted by.** `@autometa/report` (`packages/report/src/build.ts`).

**Message.**

```text
AM3409: The history limit must be a whole number of runs, 1 or more (got "many").
AM3409: append has nothing to apply to: give the history file (--history <file.jsonl>) as well.
```

**Triggered by.**

```bash
autometa-report reports/run.ndjson --history reports/history.jsonl --history-limit many
autometa-report reports/run.ndjson --append       # no history file to append to
```

**Fix.** Give a number such as `--history-limit 50`, and name the file with `--history`.

### `AM3410` {#am3410}

**Status:** emitted. **Severity:** error (a `ReportError`, a `DiagnosticError`). **Exit code:** 2 for the `autometa-report` command.

**Meaning.** A [panel module](./report.md#panels) named by `reporting.report.panels` (or `--panel`, or `panels` in `buildReport`) could not be read or built: the file is not there, it has a syntax error, or it imports something that cannot be found. The panel is bundled when the report is built, so a module that does not build stops the build. Nothing is written.

**Emitted by.** `@autometa/report` (`packages/report/src/panels/bundle.ts`). See the [report reference](./report.md#panels).

**Message.**

```text
AM3410: Cannot build the panel module "owners.panel.ts": Could not resolve "./titles.json" (owners.panel.ts:2)
```

**Triggered by.**

```ts
// autometa.config.ts
reporting: { report: { panels: ["report/missing.panel.ts"] } }   // a path relative to this file; nothing is there
```

**Fix.** Check the path (it is relative to the config's folder, or to the working folder for `--panel`) and fix the error the message quotes, with its file and line. The module and everything it imports are bundled for the browser, so it cannot import Node's modules.

### `AM3411` {#am3411}

**Status:** emitted. **Severity:** error (a `ReportError`, a `DiagnosticError`). **Exit code:** 2 for the `autometa-report` command.

**Meaning.** A [panel module](./report.md#panels) built, but this report cannot run it: it has no default export, its default export has no `register(api)` function, or it declares no `apiVersion` or one this report does not offer. A panel module says which version of the panel API it was written for, and a report refuses a version it does not know rather than guess what the module expects. Nothing is written.

**Emitted by.** `@autometa/report` (`packages/report/src/panels/bundle.ts`, with the check in `packages/report/src/panels/module.ts`). A module whose top level needs the page (it reads `document`) cannot be checked at build time; the report checks it again when it opens, and shows the same message, with the code, in a quiet strip under its header instead of the panel. A module that throws while it registers there is shown the same way, as AM3410.

**Message.**

```text
AM3411: owners.panel.ts was written for panel API version 2, and this report offers version 1. Use the @autometa/report the panel was written for, or update the panel.
AM3411: owners.panel.ts has no default export. A panel module exports { apiVersion: 1, register(api) { ... } } as its default.
```

**Triggered by.**

```ts
// owners.panel.ts
export default { apiVersion: 2, register(api) { /* ... */ } };   // this report offers version 1
```

**Fix.** Make the module's default export `{ apiVersion: 1, register(api) { ... } }`, or use the `@autometa/report` the module was written for. See [the panel API](./report.md#the-panel-api).

### `AM3412` {#am3412}

**Status:** emitted. **Severity:** error, shown on a card in the report; it does not stop the build and it is not an exit code. **Exit code:** none.

**Meaning.** A [panel](./report.md#panels) (or a note a panel adds under an HTTP exchange) threw while the report drew it in the browser: its `render` threw, or its `when` did. The report shows a quiet card in the panel's own tab, with the code, the title of the panel, the module that registered it, the place it was drawn for (the run, a group or module, a feature, or a scenario), and the message the panel threw, with its stack behind a disclosure. Nothing else in the report changes. The error is also written to the browser's console.

**Emitted by.** `@autometa/report` (`packages/report/src/app/panels.ts` and `packages/report/src/app/ui/Panels.tsx`), in the browser when the report is open. A `badge` that throws shows no badge and no card.

**Message.**

```text
AM3412: The “Owners” panel (report/owners.panel.ts) could not be drawn for module backoffice/orders. The rest of the report is not affected.
Cannot read properties of undefined (reading 'owner')
```

**Triggered by.**

```ts
api.registerPanel({
  id: "owners",
  level: "node",
  title: "Owners",
  render: (context) => api.h("p", null, context.scenarios[0].labels.owner), // throws for a node with no scenarios
});
```

**Fix.** Open the panel's stack (the disclosure on the card, or the console) and fix the module the card names. A panel is drawn once for each place it applies to, so guard against what that place may not have (a node with no scenarios, a scenario without the tag). A `when` that returns false for such a place keeps the panel off the page.

### `AM3413` {#am3413}

**Status:** emitted. **Severity:** error (a `ReportError`, a `DiagnosticError`). **Exit code:** 2 for the `autometa-report` command.

**Meaning.** `autometa-report` was given [several Messages files](./report.md#one-report-from-several-shards) that are not the shards of one run: one scenario is in two of them, a feature file differs between two, they name different repositories, revisions, implementations or [environments](./report.md#shards-and-environments) (one that records an environment and one that records none differ too), a file is named twice, or two of them each hold a [load's summary](./messages.md#autometa-media-types): a report shows one load, and would show the first one's verdict for both. Nothing is written, and a history is not changed.

**Emitted by.** `@autometa/report` (`packages/report/src/build.ts`).

**Message.**

```text
AM3413: These Messages files cannot be one report: the scenario "Pay for an order" (features/pay.feature:4) is in both "shard-1.ndjson" and "shard-2.ndjson".
AM3413: These Messages files cannot be one report: the environment is "domain" in "domain.ndjson" and "component" in "component.ndjson".
AM3413: These Messages files cannot be one report: the environment is "ci" in "shard-2.ndjson" and "shard-1.ndjson" records none.
AM3413: These Messages files cannot be one report: a load summary is in "monday.ndjson" and another in "tuesday.ndjson": a report shows one load, so build a report from each load's stream on its own.
```

**Triggered by.**

```bash
autometa-report reports/shard-1.ndjson reports/whole-run.ndjson   # the second holds the first's scenarios too
autometa-report reports/domain.ndjson reports/component.ndjson    # runs of two environments
autometa-report reports/monday.ndjson reports/tuesday.ndjson       # two loads, each with its summary
```

**Fix.** Name one file for each shard of one run. If a shard was run again, keep only its newer file, and clear the folder of files an earlier run left. Build a report of its own for each environment, and for each load. Run every shard with the same environment and the same version of Autometa.

### `AM3414` {#am3414}

**Status:** emitted. **Severity:** warning. **Exit code:** 0 (warnings never change it).

**Meaning.** `autometa-report --history <file> --append` added a run of one [environment](./report.md#a-history-and-environments) to a history whose latest run is of another. The run is appended all the same: two profiles, such as `ci` and `nightly`, may share a history. Scenarios are matched by feature file and name, so if the environments are two kinds of test, one is now compared with the other.

**Emitted by.** `@autometa/report` (`packages/report/src/build.ts`); `buildReport` returns it in `warnings`.

**Message.**

```text
AM3414 warning: This run was in the environment "nightly", and the latest run in the history file "reports/history.jsonl" was in "ci". It is appended all the same, and their scenarios are compared. For two kinds of test, keep a history file for each.
```

**Triggered by.**

```bash
pnpm exec autometa run --standalone -e ci --format messages:reports/ci.ndjson
pnpm exec autometa-report reports/ci.ndjson --history reports/history.jsonl --append
pnpm exec autometa run --standalone -e nightly --format messages:reports/nightly.ndjson
pnpm exec autometa-report reports/nightly.ndjson --history reports/history.jsonl --append
```

**Fix.** Nothing, if the two share a history on purpose. Otherwise give each environment a history file of its own, and remove the last line from the file that took a run it should not have.

## AM35xx: workers

The codes of `autometa run --standalone` when it runs feature files on [worker processes](../../concepts/how-a-run-works.md#running-on-workers) (`--workers`, `test.workers`, `AUTOMETA_WORKERS`). With one worker nothing is forked and none of them occur, except [AM3504](#am3504), which is about the option itself.

### `AM3501` {#am3501}

**Status:** emitted. **Severity:** error. **Exit code:** 1.

**Meaning.** A worker process ended while it had a feature file: it was killed by a signal, it ran out of memory, or something in a step called `process.exit`. A worker costs its file and never the run's other files. The scenario that was running fails with this error; the scenarios of the same file that had not started are reported skipped, with the reason `worker-ended`; a new worker takes the dead one's place and the other files run on. The run exits `1`. The last lines the worker wrote are part of the message, since they are often the reason.

**Emitted by.** `@autometa/cli` (`packages/cli/src/runtime/workers/pool.ts`, `accountFor`).

**Message.**

```text
AM3501: Worker 2 ended while this scenario was running (signal SIGKILL).
Run with --workers 1 to see it in one process.
```

With `--format messages` the file says the same: the scenario that was running is a test case with a failed `scenario lifecycle` hook step whose exception is this error, the scenarios of the file that had not started are skipped test cases with the outcome record reason `worker-ended`, and `testRunFinished` is `success: false` with the worker and its file in its `message`.

After the summary line, one line for each worker that ended:

```text
✗ AM3501: worker 2 ended (signal SIGKILL) while it had features/refunds.feature
```

What ended the worker is a signal where the operating system reports one (`signal SIGKILL`) and an exit code where it does not: Windows has no signals, so a killed worker reads `(exit code 1)`.

When the worker ended between two scenarios, the message says `while it had features/refunds.feature` instead of `while this scenario was running`.

**Triggered by.** A step that takes its process down:

```ts
Given("the till is on fire", () => {
  process.kill(process.pid, "SIGKILL");
});
```

```bash
pnpm exec autometa run --standalone --workers 2; echo $?   # the scenario fails with AM3501, the rest of its file is skipped, then 1
```

**Fix.** Run the file in one process to see the failure where it happens: `pnpm exec autometa run --standalone --workers 1 features/refunds.feature`. A step that calls `process.exit` should throw instead; a native crash or the operating system's out-of-memory killer shows in the lines the message quotes.

### `AM3502` {#am3502}

**Status:** emitted. **Severity:** warning. **Exit code:** 0 (warnings never change it).

**Meaning.** A worker finished its work, tore down (its worker-scoped fixtures were cleaned up and its `AfterAll` hooks ran) and did not exit within two seconds. Something it started is still open: a server, a connection, a timer. The main process killed it so the run could end, and the run's result does not change. The warning is printed once for each such worker.

**Emitted by.** `@autometa/cli` (`packages/cli/src/runtime/workers/pool.ts`).

**Message.**

```text
AM3502 warning: Worker 1 did not exit 2 seconds after its teardown, so it was killed. Something it started (a server, a connection, a timer) is still open: close it in an AfterAll hook or a fixture's cleanup.
```

**Triggered by.**

```ts
AfterAll({ name: "leave a handle open" }, () => {
  setInterval(() => undefined, 1000);   // never cleared: the worker does not end by itself
});
```

**Fix.** Close what the suite opened, in the fixture's `cleanup` or an `AfterAll` hook: end the server, destroy the connection pool, clear the timer. With one worker the same leak keeps the CLI's own process alive until it is stopped, so it is worth fixing there too.

### `AM3503` {#am3503}

**Status:** emitted. **Severity:** error. **Exit code:** 1.

**Meaning.** A worker could not be started, so the run stops: the process did not start, it ended before it said it was ready (a crash while importing the compiled project, for instance), or it speaks another version of the worker protocol than the process that started it, which means two copies of `@autometa/cli` are in use. A worker that ends later is [AM3501](#am3501), not this.

**Emitted by.** `@autometa/cli` (`packages/cli/src/runtime/workers/pool.ts`).

**Message.**

```text
AM3503: Worker 1 could not be started (exit code 1).
<the last lines the worker wrote>
Run with --workers 1 to run in this process.
AM3503: Worker 1 speaks version 2 of the worker protocol and this process speaks 1. Two copies of @autometa/cli are in use: run the command with the one the project installs.
```

**Triggered by.** A project whose step files cannot be imported in a worker's process (a top-level `process.exit`, or an import that fails there but not in the main process), or a global `autometa` that started workers from another copy of the CLI.

**Fix.** Read the lines the message quotes, or run `autometa run --standalone --workers 1` to see the error in one process. For a protocol mismatch, run the command with the CLI the project installs (`pnpm exec autometa`).

### `AM3504` {#am3504}

**Status:** emitted. **Severity:** warning. **Exit code:** 0 (warnings never change it).

**Meaning.** `--workers`, or the `AUTOMETA_WORKERS` variable, was given and the project runs on Vitest, Jest or Playwright. A worker count is the standalone runtime's: those runners keep their own (`--maxWorkers`, `--workers`), so the option does nothing. `test.workers` in the config is ignored without a word, because one config may serve two runners.

**Emitted by.** `@autometa/cli` (`warnWorkersIgnored` in `packages/cli/src/commands/run.ts`).

**Message.**

```text
AM3504 warning: --workers sets the standalone runtime's workers, so it does nothing under the "vitest" runner. Pass the runner's own option after --, or add --standalone to run with the built-in runtime.
AM3504 warning: AUTOMETA_WORKERS sets the standalone runtime's workers, so it does nothing under the "vitest" runner. Pass the runner's own option after --, or add --standalone to run with the built-in runtime.
```

**Triggered by.**

```bash
pnpm exec autometa run --workers 4              # the project's runner is vitest
AUTOMETA_WORKERS=4 pnpm exec autometa run
```

**Fix.** Add `--standalone` to use the built-in runtime's workers, or pass the runner's own option through the handover (`pnpm exec autometa run --handover -- --pool=forks`).

## AM35xx: watch mode

### `AM3510` {#am3510}

**Status:** emitted. **Severity:** error (a `WatchError`, a `DiagnosticError`). **Exit code:** `1`.

**Meaning.** `autometa run --watch` could not watch the project folder, so no run was started, or, if the watch broke while it was going, the watch ended once the run in progress had finished. The cause is the system's, named in the message: a limit on file watches or open files that is reached (`ENOSPC`, `EMFILE`), or a project folder that is gone or cannot be read (`ENOENT`, `EACCES`). A rerun that cannot be triggered by a save is of no use, so the command stops instead of watching nothing.

**Emitted by.** `@autometa/cli` (`autometa run --watch`, `packages/cli/src/watch/errors.ts`).

**Message.**

```text
AM3510: --watch cannot watch "/work/cafe": ENOSPC: System limit for number of file watchers reached, watch '/work/cafe'. Raise the system's limit on file watches, or run without --watch and start each run yourself.
```

**Triggered by.**

```bash
pnpm exec autometa run --watch    # on a machine whose limit on file watches is already used up
```

**Fix.** On Linux, raise `fs.inotify.max_user_watches` (and `max_user_instances`) with `sysctl`, or close the other tools that watch the same files. Check that the project folder exists and is readable. Without `--watch`, run `pnpm exec autometa run` each time you want a run.

## AM36xx: performance mode

The codes of [`autometa perf`](./cli.md#autometa-perf), which runs the scenarios tagged `@perf` as a load against the origins the environment lists in `perf.targets` (see [Configuration](./configuration.md#perf)). Each stops the command before or as soon as it happens, with exit code 2: a load that starts by mistake is worse than one that does not start.

### `AM3601` {#am3601}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** A request of the load went to an origin the environment's `perf.targets` does not list, so it was refused before it was sent and the load stopped. No iteration starts after it; those already running end, and the figures so far are kept. The check covers requests through `fetch` and Autometa's HTTP clients, not an undici call given a dispatcher of its own, nor a `Client` or `Pool` set as the global dispatcher, nor what a hook or step sends through a global dispatcher it has just set itself. Each request is checked after request plugins have set where it goes, and each redirect's hop after redirects, before anything is sent there. It does not cover `node:http`, `node:https` or other clients that open sockets themselves (a database driver, a raw socket). A client given a transport of your own that follows redirects itself, or your own code that follows them inside a dispatcher, is checked for what Autometa sees it send, not for the redirects followed inside it. A request that names no absolute URL, a relative one say, cannot be checked, so it is refused too. During a load, a `dispatcher` given to `new Request(url, { dispatcher })` is not used: the request is sent with the global dispatcher, so that every hop of a redirect is checked. Give it to `fetch`'s second argument instead. The global dispatcher is a guard during a load: see [what a load changes about it](../../how-to/running/run-a-load-test.md).

**Emitted by.** `@autometa/cli` (`packages/cli/src/perf/targets.ts`).

**Message.**

```text
AM3601: A request went to https://payments.example.test, which the "load" environment's perf.targets does not list (http://127.0.0.1:4000). The load stopped before sending it. Add the origin to environments.load.perf.targets if the load should reach it.
AM3601: A request named no absolute URL, so it cannot be checked against the "load" environment's perf.targets (http://127.0.0.1:4000). The load stopped before sending it. Give the request an absolute URL.
AM3601: A request was redirected from http://127.0.0.1:4000 to https://payments.example.test, which the "load" environment's perf.targets does not list (http://127.0.0.1:4000). The load stopped before sending it. Add the origin to environments.load.perf.targets if the load should reach it.
```

**Triggered by.** A step that calls a service the load was not pointed at (a payment provider, an identity server), a base URL read from another environment, or a redirect to another host.

**Fix.** If the load should reach the origin, add it to `environments.<name>.perf.targets`. A leading `*.` matches its subdomains: `https://*.staging.example.test`. If it should not, give the step a stub for it in the load's environment.

### `AM3602` {#am3602}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** The load asks for more virtual users, a higher rate or a longer run than its limits allow, so it does not start. The limits are the environment's `perf.limits`, or 100 virtual users, 200 arrivals a second and 15 minutes when it sets none. The check is on the model as it will run, after `--vus`, `--rate`, `--duration` and `--iterations`. A closed model that only counts iterations has no length to check, beyond its warm-up: it starts, and is stopped at the duration limit, which is not this error.

**Emitted by.** `@autometa/cli` (`packages/cli/src/perf/model.ts`).

**Message.**

```text
AM3602: The load asks for 101 virtual users, above its limit of 100. Raise environments.<name>.perf.limits.vus if the target can take it.
AM3602: The load asks for 300 arrivals a second, above its limit of 200. Raise environments.<name>.perf.limits.rate if the target can take it.
AM3602: The load asks for 16m, above its limit of 15m. Raise environments.<name>.perf.limits.duration if the target can take it.
```

**Triggered by.** A model or a command-line override bigger than the ceilings, such as `--vus 500` on an environment with no `limits`.

**Fix.** Ask for less, or raise the limit in the environment when its target is sized for it: `limits: { vus: 250, duration: "30m" }`.

### `AM3603` {#am3603}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** The environment `autometa perf` runs in declares no `perf` block, so there is no load to run and no targets to allow. With no `-e`, the command ran in `default`, which cannot declare one.

**Emitted by.** `@autometa/cli` (`packages/cli/src/commands/perf.ts`).

**Message.**

```text
AM3603: The "load" environment declares no load. Add one under environments.load.perf, with the origins it may reach and its model: perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 } }.
AM3603: A load runs in an environment that declares one: pick it with -e <name>, and give it perf under environments.<name>.perf. default cannot declare perf, so no run loads a target by accident.
```

**Triggered by.** `autometa perf` without `-e`, or with an environment that has no `perf`.

**Fix.** Pass `-e <name>` for an environment with a `perf` block, or add one to it (see [Configuration](./configuration.md#perf)).

### `AM3604` {#am3604}

**Status:** emitted. **Severity:** error. **Exit code:** 2 from `autometa perf`; `4` from `autometa verify`. The [preflight](./cli.md#the-preflight) of `autometa run` prints it and the run goes on, since a plain run gives the tag no meaning; `--strict` stops it with `4`.

**Meaning.** A scenario's `@perf:weight=` tag does not give a number above 0, so a load cannot weight its mix. `autometa perf` does not start; `verify` and the preflight of `autometa run` say so before any load is tried, under the same code and from the same grammar.

**Emitted by.** `planProject` in `@autometa/project` at plan time, and `@autometa/cli` (`packages/cli/src/perf/selection.ts`) at load time.

**Message.**

```text
AM3604: The @perf:weight=0 tag on Scenario "Order a drink" gives no weight a load can use: a weight is a number above 0, such as @perf:weight=3.
AM3604: "Ordering › Order a drink" has @perf:weight=many, but a weight is a number above 0, such as @perf:weight=3.
```

The first is the plan's, with the file and line of the element the tag is on; the second is `autometa perf`'s, with the scenario's full name.

**Triggered by.** `@perf:weight=0`, a negative number, a word, or nothing after the `=`.

**Fix.** Give a positive number, such as `@perf:weight=3`, or remove the tag for the default weight of 1. An outline's weight is shared by its rows.

### `AM3605` {#am3605}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** No scenario the command registered carries `@perf` or a `@perf:` tag, so the load has nothing to run. `--tags` and `test.tagFilter` can narrow the load, never widen it.

**Emitted by.** `@autometa/cli` (`packages/cli/src/commands/perf.ts`).

**Message.**

```text
AM3605: No scenario is in the load. Tag the scenarios to run under load @perf, or @perf:weight=N to weight them; a tag on the feature takes in every scenario of it.
```

**Triggered by.** A suite with no `@perf` tags yet, paths or `-g`/`-m` that leave out the tagged features, or a `--tags` expression that excludes them.

**Fix.** Tag the scenarios to load, or widen the paths and the expression.

### `AM3606` {#am3606}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** `perf.thresholds.scenarios` names a scenario that is not in the load, `perf.thresholds.steps` names an expression that no step definition of the load's features has, or `perf.thresholds.periods` names a period that `perf.periods` does not declare. The names under a period's thresholds are checked the same way, and the message gives the path they were written under. The load does not start: a name that does not match would only fail at the end of a long load. A bound on an operation is not checked here, since an operation is known only once it is called; one no call reached fails at the end.

**Emitted by.** `@autometa/cli` (`packages/cli/src/perf/thresholds.ts`).

**Message.**

```text
AM3606: perf.thresholds.scenarios names "Ordering › Order drinks", which is not a scenario of the load. Name one as the summary shows it: "Ordering › Order a drink", "Ordering › Read the menu".
AM3606: perf.thresholds.steps names "I order a {string}", which is not the expression of a step definition the load uses. A step is named by its definition's expression, as written in the step file: "I order an {string}", "I read the menu".
AM3606: perf.thresholds.periods names "lunch", which is not a period of perf.periods. Name one it declares: "search alone", "search under the feed".
```

**Triggered by.** A renamed scenario, step or period, a scenario named without its feature (`Order a drink` for `Ordering › Order a drink`), or a step named by its text (`I order an "espresso"`) and not its expression.

**Fix.** Copy the name from the message, or from the summary of a load.

### `AM3607` {#am3607}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** `autometa perf --workers <n>` asks for more worker processes than the load has virtual users: a closed model's `vus`, or an open model's `maxVus`. Each worker carries one user at least, so the extra ones would have nothing to do. Nothing is sent.

**Emitted by.** `@autometa/cli` (`packages/cli/src/commands/perf.ts`).

**Message.**

```text
AM3607: --workers 4 is more workers than the load has virtual users (2): each worker carries one at least. Use fewer workers, or more users.
```

**Triggered by.** `--workers` raised for a bigger machine while `--vus` (or the environment's model) stayed small.

**Fix.** Lower `--workers`, or raise `--vus`.

### `AM3608` {#am3608}

**Status:** emitted. **Severity:** error. **Exit code:** 1.

**Meaning.** One of a load's worker processes ended before it said its share was done: it crashed, ran out of memory, or was killed. It stops the load: the other workers are stopped, the figures measured so far are printed and judged, and the summary names the worker: `Worker 2 stopped the load: ` and this message. The load-summary record's `stoppedBy` is `{ worker, error }`. The command exits with `1`, or with `8` when a threshold failed as well. A worker sends its figures before it tears down. One that ends while tearing down does not stop the load: the others carry on, its share is counted, and the message, `Worker 2 of the load ended while it tore down, after its figures were counted`, is listed in the record's `teardownFailures` as `{ kind: "worker", worker, error, count }`, under the line `Teardown failed · worker 2`. The command then exits with `1`, or `8` when a threshold failed as well.

**Emitted by.** `@autometa/cli` (`packages/cli/src/perf/pool.ts`).

**Message.**

```text
AM3608: Worker 2 of the load ended before its share was done (exit code 134).
```

**Triggered by.** A worker that runs out of memory (exit code 134), a suite that calls `process.exit`, or a worker killed from outside.

**Fix.** Read what the worker wrote before it ended, above the message. For memory, carry fewer virtual users in each worker: use more workers, or fewer users.

### `AM3609` {#am3609}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** `perf.thresholds.scenarios` names a scenario by its full name, and two features of the load have a scenario of that name. The load does not start: a bound that could mean either would judge the wrong one. Name it with its feature's file instead, as `"<file>: <full name>"`; that form always names one scenario.

**Emitted by.** `@autometa/cli` (`packages/cli/src/perf/thresholds.ts`).

**Message.**

```text
AM3609: perf.thresholds.scenarios names "Order a coffee", which two features have: features/orders.feature and features/kiosk.feature. Say which, as "<file>: <full name>": "features/orders.feature: Order a coffee", "features/kiosk.feature: Order a coffee".
```

**Triggered by.** Two features that each have a scenario of one name, such as a counter and a kiosk that both order a coffee, with a threshold on that name.

**Fix.** Copy the qualified form for the one you mean from the message: `scenarios: { "features/kiosk.feature: Order a coffee": { p95: "< 1s" } }`. To bound both, write both.
### `AM3610` {#am3610}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** The groups of `perf.groups` do not share out the load's scenarios: a scenario is selected by two groups or by none, or a group selects no scenario. The load does not start. A scenario has one set of figures, so it cannot run under two models, and one that no group takes would drop out of the load without a word.

**Emitted by.** `@autometa/cli` (`packages/cli/src/perf/groups.ts`).

**Message.**

```text
AM3610: "Menu updates › Change a price" (features/menu-updates.feature) is selected by two groups, "feed" and "search". A scenario runs in one group: change a select, or the scenario's tags, so that only one takes it.
AM3610: No group selects "Ordering › Read the menu" (features/ordering.feature), a scenario of the load. Every scenario of the load runs in a group: give it a tag a group's select takes, or narrow the load with --tags.
AM3610: The "feed" group selects no scenario of the load (select: "@feed"). Give a scenario of the load a tag it selects, or remove the group.
```

**Triggered by.** Two `select` expressions that overlap, a scenario tagged `@perf` without a tag any group selects, a tag renamed in the features and not in the config, or `-t`, `-g`, `-m` or a path that takes every scenario of a group out of the load.

**Fix.** Change the `select` expressions or the tags so that each scenario of the load has one group. To run part of the load, leave out the whole group in a `perf` of another environment. See [Give groups of scenarios a model each](../../how-to/running/scale-a-load-test.md#give-groups-of-scenarios-a-model-each).

### `AM3611` {#am3611}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** `perf.periods` describes windows a load cannot keep: two of them overlap, one does not close after it opens, one has a time that is not a whole second, two are the `baseline`, or one closes after the load's planned end. An iteration belongs to one period at most, and nothing is due after the load's end. The load does not start. The planned end is known when the model, or every group's model, says how long it runs; a load that counts iterations has none, so only the other checks apply.

**Emitted by.** `@autometa/cli` (`packages/cli/src/perf/periods.ts`).

**Message.**

```text
AM3611: perf.periods "search alone" (0:00-1:00) and "search under the feed" (0:30-6:00) overlap. An iteration belongs to one period at most: close one no later than the other opens.
AM3611: perf.periods "search alone" opens at 2:00 and closes at 1:00: from comes before to.
AM3611: perf.periods "search alone" and "search under the feed" are both the baseline: one period at most is the one the others are compared with.
AM3611: perf.periods "search under the feed" closes at 6m, after the load's planned end, 5m 15s: nothing is due after it. Close the period by then, or make the load longer.
AM3611: perf.periods "search alone" has a time that is not a whole second (1500ms): a period opens and closes on a second.
```

**Triggered by.** A `from` or `to` changed in one period and not its neighbour, or a model shortened, by config or by `--duration`, so that a period now runs past it.

**Fix.** Close each period no later than the next opens, mark one `baseline` at most, and keep every `to` within the load's length, or make the load longer.

## AM37xx: UI layer {#am37xx-ui-layer}

### `AM3701` {#am3701}

**Status:** emitted. **Severity:** error (a `UIError`, a `DiagnosticError`).

**Meaning.** A child of a component or a page has a name the declaration or the bound element uses for itself: `within`, `kind`, `path`, `named`, `at` or `locator`, or `page` on a page. TypeScript refuses the same names; this is for code it does not check.

**Emitted by.** `@autometa/playwright` (`packages/playwright/src/ui/declarations.ts`).

**Message.**

```text
AM3701: "path" in "basket" is a name a declaration keeps for itself. Rename the child.
```

**Triggered by.**

```ts
component("basket", { path: text(by.testId("path")) });
```

**Fix.** Give the child another name.

### `AM3702` {#am3702}

**Status:** emitted. **Severity:** error (a `UIError`, a `DiagnosticError`).

**Meaning.** What was given as a child, as a list's item or to `on` does not fit: a page as a child, a locator with no element kind, an item that is not a component, or a value that is not a declaration.

**Emitted by.** `@autometa/playwright` (`packages/playwright/src/ui/declarations.ts`).

**Message.**

```text
AM3702: "total" in "basket" is a locator without a kind, such as button(...), not an element, a component or a list.
```

**Triggered by.**

```ts
component("basket", { total: by.testId("total") });
```

**Fix.** Give the locator a kind, such as `text(by.testId("total"))`, and give `list` a component.

### `AM3703` {#am3703}

**Status:** emitted. **Severity:** error (a `UIError`, a `DiagnosticError`).

**Meaning.** A page declaration was bound inside a `Locator`. A page is opened in a browser page.

**Emitted by.** `@autometa/playwright` (`packages/playwright/src/ui/bound.ts`).

**Message.**

```text
AM3703: "menu" is a page: bind it to a browser page, not inside a Locator.
```

**Triggered by.**

```ts
on(page.getByRole("dialog"), MenuPage);
```

**Fix.** Bind the page with `on(page, MenuPage)`, or bind one of its components inside the locator, as in `on(dialog, Basket)`.

### `AM3704` {#am3704}

**Status:** emitted. **Severity:** error (a `UIError`, a `DiagnosticError`).

**Meaning.** Roles or participants were declared wrongly: `defineRoles` was given no role or a role twice, `participants(roles, options)` leaves a role out or names one that is not declared, a device is not one Playwright describes, a sign-in is neither an action nor a file, or a step bound a name to a role that is not one, or bound a participant again after their browser opened. TypeScript refuses most of these; this is the same check at run time.

**Emitted by.** `@autometa/playwright` (`packages/playwright/src/ui/roles.ts`, `participants.ts`, `action.ts`).

**Message.**

```text
AM3704: participants(roles, options): roles has no barista. Configure every role, even as {}.
```

**Triggered by.**

```ts
participants(cafeRoles, { roles: { customer: {} } });
```

**Fix.** Configure every role of the `defineRoles(...)` the fixture is given, name devices as Playwright's `devices` does (a custom one goes in the role's `context`), and bind each participant once, before they act.

### `AM3705` {#am3705}

**Status:** emitted. **Severity:** error (a `UIError`, a `DiagnosticError`). It fails the step.

**Meaning.** A step named a participant (`{participant}`, or `participants.get(name)`) that is not bound in the scenario and is not a configured persona or the default participant.

**Emitted by.** `@autometa/playwright` (`packages/playwright/src/ui/participants.ts`).

**Message.**

```text
AM3705: "Maria" is not a participant in this scenario: the bound names are Johnny, Sara. Bind one with a step such as "Given Maria is a customer".
```

**Triggered by.** A scenario whose steps bind Johnny and Sara, and then say "Then Maria sees her order is ready".

**Fix.** Bind the name in an earlier step (`Given Maria is a customer`), or list it under the fixture's `personas`. Names are bound for one scenario only.

### `AM3706` {#am3706}

**Status:** emitted. **Severity:** error (a `UIError`, a `DiagnosticError`). It fails the first step that needs the role.

**Meaning.** A role's saved sign-in failed: its action threw, or its `storageState` file does not exist. The error names the role and the action's name, never its arguments. A failed sign-in is not kept: the next scenario that needs the role tries again.

**Emitted by.** `@autometa/playwright` (`packages/playwright/src/ui/sign-in.ts`, `participants.ts`).

**Message.**

```text
AM3706: The customer role's sign-in, "sign in", failed: locator.fill: Timeout 30000ms exceeded.
```

**Triggered by.** A role with `signIn: signInAs(...)` whose action cannot find the sign-in form, or `signIn: ".auth/barista.json"` before a setup project has written the file.

**Fix.** Fix the action, which runs as a nested step of the step that first needed the role, or run the setup project that writes the file first.

### `AM3707` {#am3707}

**Status:** emitted. **Severity:** error (a `UIError`, a `DiagnosticError`). It fails the step.

**Meaning.** A participant's browser could not be opened: `{participant}` found no `participants` fixture in the world, or Playwright's context has no browser to make another context in (a persistent context, or Android).

**Emitted by.** `@autometa/playwright` (`packages/playwright/src/ui/roles.ts`, `participants.ts`).

**Message.**

```text
AM3707: {participant} found no participants in the world: declare the fixture under that name, fixtures() { return { participants: participants(roles, { ... }) }; }, on the node or one above it.
```

**Triggered by.** A node that lists `cafeRoles.participant` in `parameterTypes` but declares the fixture under another name, or not at all.

**Fix.** Declare `participants: participants(roles, options)` in the `fixtures` of the node that lists the parameter types, or of a node above it, on a node that declares `playwright: ["context"]` or `["page"]`.

## AM41xx: HTTP request building

The fluent request builder of `@autometa/http` raises these itself, before a request is sent or instead of one, as an `HTTPBuilderError` (its `code` is the one on this page, and its message starts with it). `HTTPStatusError`, which `res.expect(...)` throws, is a failure and has no code (see [What an error carries](#what-an-error-carries)). See [Typing and validating a response](../api/http-client.md#typing-and-validating-a-response-returns) and the sections after it for how each method is used.

### `AM4101` {#am4101}

**Status:** emitted. **Severity:** error.

**Meaning.** A route has a `{placeholder}` that has no value: `.path({ ... })` left it out, gave it `undefined` or `null`, or gave it an empty string (which would silently shorten the URL), or a request whose route still has a `{placeholder}` was sent, which only a route built at run time can do (a literal route is stopped by the compiler).

**Emitted by.** `@autometa/http` (`HTTP.path` through `HTTPRequestBuilder.fillPath` in `packages/http/src/http-request.ts`, and the check made when a request is sent in `packages/http/src/http.ts`).

**Message.**

```text
AM4101: .path({ ... }): in the route /v1/orgs/{orgId}/jobs/{jobId}, {orgId} has no value.
```

**Triggered by.**

```ts
await http.route("v1", "orgs", "{orgId}", "jobs", "{jobId}").path({ jobId: "j_1" }).get();
```

**Fix.** Give every `{placeholder}` of the route a value: `.path({ orgId: "acme", jobId: "j_1" })`. A value that may be empty is a mistake to catch here, so check it where it is read. For a route built at run time, call `.path(...)` before the verb.

### `AM4102` {#am4102}

**Status:** emitted. **Severity:** error.

**Meaning.** `.path({ ... })` was given a name the route has no `{placeholder}` for. The message lists the placeholders the route does have and suggests the nearest name.

**Emitted by.** `@autometa/http` (`HTTPRequestBuilder.fillPath` in `packages/http/src/http-request.ts`).

**Message.**

```text
AM4102: .path({ ... }) has "jobID", but the route /v1/jobs/{jobId} has only {jobId}. Did you mean "jobId"?
```

**Triggered by.**

```ts
await http.route("v1", "jobs", "{jobId}").path({ jobID: "j_1" }).get();
```

**Fix.** Rename the key to the placeholder, or write the placeholder into the route. In TypeScript the compiler reports the same mistake when the route is a literal.

### `AM4103` {#am4103}

**Status:** retired. **Severity:** error (when it was emitted).

**Meaning.** `res.expect(...)` threw this when the response's status was not the one expected. That is a failure of the scenario, not a diagnostic, and a failure has no code: `HTTPStatusError` is still thrown, with the same text, but it is an `HTTPError` with no `code`, and the message starts with the method and the URL. `res.expect` is a hard precondition, so it throws; a response that is never `expect`ed still resolves, whatever its status. The error holds the request and the response, redacted as any `HTTPError` is, and has `expected` and `status`. **Retired:** the code went with the change to a failure; nothing emits `AM4103`.

**Emitted by.** Nothing. `HTTPStatusError` in `@autometa/http` (`packages/http/src/errors.ts`) used to carry it.

**Message.**

```text
GET https://api.example.test/v1/jobs/j_1 responded 404 (Not Found); expected 200.
```

**Triggered by.** Nothing in a current release. It was a call such as this, on a response with a `404` status:

```ts
const res = await http.route("v1", "jobs", "j_1").get();
res.expect(200);
```

**Fix.** Find out why the server answered with that status (the response is on the error: `error.response`). If the status is a legitimate answer, say so: `res.expect([200, 404])` or `res.expect("<500")`. The URL in the message is masked the way the request on the error is, so a secret in it is not printed.

### `AM4104` {#am4104}

**Status:** emitted. **Severity:** error.

**Meaning.** `res.expect(...)`, or the `toHaveStatus(...)` matcher, was given something that is not an expectation: a number that is not a status, a class that does not exist (`"6xx"`), a name that is not a reason phrase, a comparison that does not parse, an empty list, or a value of another kind (a range `{ min, max }` or a predicate, which `toHaveStatus` no longer takes). A name that is nearly a reason phrase suggests it. The message begins with the call that was given it, so it says which one to look at.

**Emitted by.** `@autometa/http` (`parseExpectation` in `packages/http/src/status-expectation.ts`, which `res.expect(...)` and the `toHaveStatus` check call with their own names).

**Message.**

```text
AM4104: res.expect(...) was given "Creatd", which is not a status, a class ("2xx"), a name or a comparison ("<500"). Did you mean "Created"?
```

**Triggered by.**

```ts
res.expect("Creatd");
```

**Also triggered by.** `toHaveStatus(...)` on a chain, which takes the same expectations as `res.expect(...)`. It is a usage error, not a failed check: a soft node throws it at once and does not collect it with the failures of the step.

```ts
ensure(res).toHaveStatus("Creatd");
```

```text
AM4104: toHaveStatus(...) was given "Creatd", which is not a status, a class ("2xx"), a name or a comparison ("<500"). Did you mean "Created"?
```

A pair such as `[200, 299]` is a list of two statuses, any of which will do; for a range write `"2xx"` or `">=200"`.

**Fix.** Write the expectation as a status (`201`), a class (`"2xx"`), a reason name (`"Created"`), a comparison (`"<500"`, `">=200"`) or a list of these.

### `AM4105` {#am4105}

**Status:** emitted. **Severity:** error.

**Meaning.** `.returns({ ... })` has a key that is neither a status (`200`) nor a status class (`"4xx"`). The classes are `"1xx"` to `"5xx"`; a status is three digits from 100 to 599.

**Emitted by.** `@autometa/http` (`HTTP.returns` in `packages/http/src/http.ts`).

**Message.**

```text
AM4105: .returns({ ... }) takes a status (200) or a status class ("4xx") as each key, and "ok" is neither.
```

**Triggered by.**

```ts
http.returns({ ok: Menu });
```

**Fix.** Key each schema by a status or a class: `.returns({ 200: Menu, "4xx": Problem })`. To describe every response with one type and no validation, use `.returns<Menu>()`.

### `AM4106` {#am4106}

**Status:** emitted. **Severity:** error.

**Meaning.** `.raw(...)` was given something other than a string or bytes. It sends exactly what it is given, so it does not choose how to encode an object. The message says what it was given and points to `.data(...)`, which sends an object as JSON.

**Emitted by.** `@autometa/http` (`HTTP.raw` in `packages/http/src/http.ts`).

**Message.**

```text
AM4106: .raw(...) sends a string or bytes exactly as given, and was passed an object. To send an object as JSON, use .data(...).
```

**Triggered by.**

```ts
http.route("v1", "jobs").raw({ batchSize: 1 });
```

**Fix.** To send an object, use `.data({ batchSize: 1 })`. To send a payload that is wrong on purpose, pass the text: `.raw('{"batchSize":')`; bytes are an `ArrayBuffer`, a typed array or a `Buffer`.

### `AM4107` {#am4107}

**Status:** emitted. **Severity:** error.

**Meaning.** `ensure.http.last({ method, path, operationId })` (or `lastHttpResponse(filter)`) could not give a response: the filter has no key, no exchange of the running scenario matches it, or the last one that matches got no response because the call failed first. The message lists the scenario's exchanges, by method, route template and status, so a misspelt path or a call that was never made is visible. A URL in the list is masked the way the request on an `HTTPError` is.

**Emitted by.** `@autometa/http` (`lastHttpResponse` in `packages/http/src/ledger/ledger.ts`).

**Message.**

```text
AM4107: no HTTP exchange in this scenario matches { method DELETE, path /v1/jobs }. The scenario made this exchange: GET /v1/jobs/{jobId} -> 201.
```

**Triggered by.**

```ts
ensure.http.last({ method: "DELETE", path: "/v1/jobs" }).toHaveStatus(204);
```

**Fix.** Check the filter against the list in the message: a path matches the route template (`/v1/jobs/{jobId}`) or the path that was requested (`/v1/jobs/j_1`), a method in any case. If the list is empty, the call was made outside the scenario's steps or by a client without the ledger: use `httpClient()` (or add `ledgerPlugin()`). If the call failed, the error it threw is the thing to look at.

### `AM4108` {#am4108}

**Status:** emitted. **Severity:** error.

**Meaning.** A `{placeholder}` of the route, filled by `.path({ ... })`, would make a whole URL segment `.` or `..` (or the same with `%2e` for a dot, in either case). A URL resolves those segments before it is sent, so the request would reach the parent path, not the one written. Encoding the value does not help: `encodeURIComponent` leaves a dot as it is, and an encoded `%2e` is decoded to a dot by the URL. The check looks at the route segment as it is written, so `jobs/{id}` is checked as `jobs` and `{id}`, and `a.b`, `..a` and `v1.2` are not dot segments and are sent.

**Emitted by.** `@autometa/http` (`HTTPRequestBuilder.fillPath` and `dotSegmentFrom` in `packages/http/src/http-request.ts`).

**Message.**

```text
AM4108: .path({ ... }) in the route /v1/jobs/{jobId} would make the URL segment "..", which a URL resolves to a parent path. Give the placeholder a value that is not "." or "..".
```

**Triggered by.**

```ts
await http.route("v1", "jobs", "{jobId}").path({ jobId: ".." }).get();
```

**Fix.** Give the placeholder a value that is an identifier, not a dot segment. If the value comes from input you do not control, check it where it is read: a value of `.` or `..` is never a valid id in a path, so reject it there rather than sending it.

### `AM4109` {#am4109}

**Status:** emitted. **Severity:** error.

**Meaning.** A request has a `.returns({ ... })` map and is streaming (`.asStream()`, `.streamResponse(true)`, `sharedStreamResponse(true)` or the `stream()` verb). `.returns({ ... })` says what a body is and validates it; a streamed body is the transport's raw stream, which is never read, so it is never validated, and the schemas would be a promise nothing keeps. The request is refused before anything is sent. In TypeScript, `.asStream().returns({ ... })` does not compile either, and a streamed response is typed `unknown` whatever `.returns` said before it. `.returns<T>()` is not refused: it validates nothing, so it may say what a stream is.

**Emitted by.** `@autometa/http` (`HTTP.dispatchAttempts` in `packages/http/src/http.ts`).

**Message.**

```text
AM4109: .returns({ ... }) validates a body, and a streamed body is not read, so they cannot be combined. Drop .asStream() / .streamResponse(true), or drop .returns({ ... }) (.returns<T>() validates nothing and is fine).
```

**Triggered by.**

```ts
await http.route("v1", "exports", "j_1").returns({ 200: ExportJob }).asStream().get();
```

**Fix.** To read the stream, drop `.returns({ ... })` (or use `.returns<Readable>()` to say what it is). To validate the body, drop `.asStream()`; to do both, read the stream yourself and validate what you read.

### `AM4110` {#am4110}

**Status:** emitted. **Severity:** error.

**Meaning.** The body of a response on a success status (2xx) that should be JSON is not. The client reads a body by the response's `Content-Type`, as the web does: a JSON type (`application/json`, and any `+json` type such as `application/problem+json`) is parsed, and a body that does not parse is this error, not a body left as text. It happens when a server sends a truncated or malformed document with a 200, when a gateway answers an HTML page with a success status, and when a request says `.parseAs("json")` for a body that is something else. **On a status that is not a success the body is never this error**: a proxy's HTML `502` that kept the API's `application/json` stays text, decoded by its charset, so the status handling runs on it (`throwOnServerError`, the retry policy, `res.expect`) and the page is in `response.data`. The message has the status, the content type, the parser's reason and the start of the body (500 characters), all with any `.secret()` value masked, including what the parser quotes of the body, so the page that was sent is on the screen. The error has `status`, `contentType` and `excerpt`. A response with any other type, or none, is never read as JSON, so a text `123` stays the string `"123"`.

**Emitted by.** `@autometa/http` (`transformResponse` in `packages/http/src/transform-response.ts`, called for every response that is not streamed).

**Message.**

```text
AM4110: the response (status 200, application/json) is not valid JSON, though its content type says it is: Unexpected token '<', "<!doctype "... is not valid JSON. The body starts: <!doctype html><html><body><h1>Welcome</h1></body></html> If the server sends JSON under another content type, call .parseAs("json"); to read this body as it is, call .parseAs("text").
```

**Triggered by.**

```ts
// The server answered 200 with an HTML page and Content-Type: application/json.
await http.route("v1", "orders", "o_1").get();
```

**Fix.** Read the start of the body in the message: a success status with an HTML page is usually a login redirect, a captive portal or a misconfigured route. If the server really does send something that is not JSON under a JSON type, read it as it is with `.parseAs("text")` (or `.parseAs("bytes")`). A request that said `.parseAs("json")` for a body that is not JSON has the wrong override: remove it, or fix the server's `Content-Type`.

### `AM4111` {#am4111}

**Status:** emitted. **Severity:** error.

**Meaning.** A text response names a `charset` that this runtime cannot decode, such as `Content-Type: text/plain; charset=klingon`. A text body (`text/*`, `application/xml` and any `+xml` type) is a string decoded by its `charset` parameter, UTF-8 when it names none, and `latin1`, `iso-8859-1`, `utf-16le` and the other labels the runtime knows are read as they say. A label it does not know is this error, not a guess.

**Emitted by.** `@autometa/http` (`transformResponse` in `packages/http/src/transform-response.ts`).

**Message.**

```text
AM4111: the response (status 200, text/plain) names the charset "klingon", which this runtime cannot decode. Read the bytes with .parseAs("bytes") and decode them yourself.
```

**Triggered by.**

```ts
// The server answered with Content-Type: text/plain; charset=klingon.
await http.route("v1", "notes", "n_1").get();
```

**Fix.** Ask for the body as bytes and decode it with a decoder that knows the charset: `const { data } = await http.route("v1", "notes", "n_1").parseAs("bytes").get();`. Or fix the `Content-Type` of the server.

### `AM4112` {#am4112}

**Status:** emitted. **Severity:** error.

**Meaning.** An HTTP client was given an OpenAPI spec by name (`spec: "back-office"`) and the name cannot be resolved. A name is looked up in the `openapi.specs` of the config of the project that is running, so the config and the client agree on which file a name means. The error says which of three things is wrong: the config has no spec by that name (it lists the specs it has, and the nearest name when one is close), the config has no `openapi.specs` at all, or there is no project to look in because the code runs outside a run, in a plain script. A spec file that is named but cannot be read or does not parse is not this error: it is the spec loader's own (`AM4401` to `AM4409`), with the file and the line. `@autometa/openapi` not being installed is this error too, because a name needs it to read the file.

**Emitted by.** `@autometa/http` (`HTTP.create`, `HTTP.with` and `HTTP.withSpec` check the name as the client is built; the first call, or `resolveSpec()`, loads the file and reports the other two; `defineHttpSteps` checks the names of a pack's `spec` and `specs` as the pack is defined).

**Message.**

```text
AM4112: The HTTP client was given the spec "back-ofice", but the config's `openapi.specs` has no spec of that name. Known: back-office, api, catalogue. Did you mean "back-office"?
AM4112: The HTTP client was given the spec "cafe", but the config has no `openapi.specs`, so there is no spec of that name. Add `openapi: { specs: { "cafe": { source: "path/to/cafe.yaml" } } }` to the config, or pass a spec object (`loadSpec(...)`, `createSpec(...)`).
AM4112: The HTTP client was given the spec "cafe", but there is no project to resolve it against. A name is looked up in the config's `openapi.specs` while Autometa runs a project; outside a run (a script) pass a spec object (`loadSpec(...)`, `createSpec(...)`).
```

**Triggered by.**

```ts
// autometa.config.ts has openapi: { specs: { "back-office": { source: "specs/back-office.yaml" } } }
export const root = defineSuite({
  fixtures() {
    return { http: httpClient({ baseUrl: "https://admin.example.test", spec: "back-ofice" }) };
  },
});
```

**Fix.** Write the name as the config does (the message lists them), or add the spec to `openapi.specs`. In a script, outside a run, load the spec yourself and pass it: `HTTP.create({ spec: await loadSpec("specs/cafe.yaml") })`. See [give a client its spec by name](../../how-to/http-and-apis/openapi.md#give-a-client-its-spec-by-name).

### `AM4113` {#am4113}

**Status:** emitted. **Severity:** error.

**Meaning.** A redirect cannot be followed. The HTTP client follows redirects itself (at most 10, as `fetch` does), so each hop can be recorded, and it refuses three things: a chain of more than 10 redirects (a loop, or a service that bounces a request around), a `Location` that is not an `http` or `https` URL (`ftp://...`, or text that is no URL at all), and a `307` or `308` for a request whose body is a one-shot stream (a `ReadableStream` or an async iterable) that cannot be sent again. A string, bytes, `URLSearchParams`, `Blob` and `FormData` can, and are. The message names the chain: the status and the URL of every hop, with query strings and fragments left out (`?…`), because a redirect to a signed URL carries a credential in them. It is thrown inside the request, so it arrives as the `cause` of an [`HTTPTransportError`](../api/http-client.md#when-no-response-arrives-httptransporterror) whose message starts `GET <url> failed: AM4113: ...`.

**Emitted by.** `@autometa/http` (the fetch transport, `packages/http/src/fetch-transport.ts`).

**Message.**

```text
AM4113: The request was redirected more than 10 times without reaching a response, which is a loop or a chain that is too long. The chain: 302 https://cafe.example.test/orders/o_1/receipt → 302 https://cafe.example.test/files/o_1 → ... Set redirects to "manual" to see the first redirect instead of following it.
```

**Triggered by.**

```ts
// The receipt route redirects to the file route, and the file route redirects back.
await http.route("orders", "o_1", "receipt").get();
```

**Fix.** Read the chain: a loop is the service's, and `redirects: "manual"` shows the first redirect (`const res = await http.route(...).redirects("manual").get()`) so a check can say what it answered. For a `Location` that is not an `http` or `https` URL, fix the service. For a body that cannot be sent again, send it as a string or bytes, or use `redirects: "manual"` and follow the redirect yourself. See [redirects](../api/http-client.md#redirects).

### `AM4114` {#am4114}

**Status:** emitted. **Severity:** error.

**Meaning.** A `mask`, `reveal` or `redirects` option of an HTTP client or of one request is not valid. The message says which part and what the option takes. It is thrown where the option is written (when the client is built, or before the request is sent), never in the middle of a run. The cases: a `mask` that is not an object or a list of objects, a key it does not take (`feilds`), a list entry that is not a non-empty string, a field path with an empty segment (`a..b`), a `where` that is not an operationId or `"METHOD /path/{param}"`, a `where` in the `mask` of one request (the request is the operation), a `reveal` of a built-in name (a credential header, a signed-URL parameter) from a client or a rule with `where` (only one request can show those), and a `redirects` that is not `"follow"` or `"manual"`.

**Emitted by.** `@autometa/http` (`clientMaskLayers` and `requestMaskLayers` in `packages/http/src/masking.ts`, `redirectMode` in `packages/http/src/redirects.ts`).

**Message.**

```text
AM4114: mask has "feilds", which it does not take. It takes headers, query, fields, reveal, where.
AM4114: mask.reveal names the query parameter "x-goog-signature", which Autometa masks for every exchange because it carries a credential. Only the mask of one request can show it: client.get({ mask: { reveal: { ... } } }).
AM4114: redirects takes "follow" (the default) or "manual", and was given "never". With "manual" a 3xx is returned as the response, so a check can assert the redirect itself.
```

**Triggered by.**

```ts
HTTP.create({ mask: { feilds: ["**.password"] } });
HTTP.create({ mask: { reveal: { query: ["X-Goog-Signature"] } } });
await http.route("orders").get({ redirects: "never" });
```

**Fix.** Use the key the message names. To show a built-in name, put the `reveal` in the `mask` of the one request that needs it. See [masking by name](../api/http-client.md#masking-by-name).

### `AM4115` {#am4115}

**Status:** emitted. **Severity:** error.

**Meaning.** `reporting.mask` in the config is not valid. It takes `headers`, `query` and `fields`: lists of names (an entry is a non-empty string, and a `fields` path has no empty segment). It takes no `reveal` and no `where`: the config masks for every client and every operation, and a client or a request is the narrower scope that shows a name again or limits it to an operation. Config load stops at the first problem, so no run starts.

**Emitted by.** `@autometa/config` (`ReportingMaskSchema`, `packages/config/src/schema.ts`).

**Message.**

```text
AM4115: reporting.mask takes no reveal: the config masks for every client, and a client or a request is the narrower scope that shows a name again. Put reveal in the HTTP client's mask (httpClient({ mask: { reveal: { ... } } })) or in one request's mask.
```

**Triggered by.**

```ts
// autometa.config.ts
export default defineConfig({
  default: { reporting: { mask: { fields: ["**.password"], reveal: { fields: ["password"] } } } },
});
```

**Fix.** Keep the names the config masks in `reporting.mask` and move the `reveal` to the HTTP client that needs the value, or to one request. See [`reporting.mask`](./configuration.md#reportingmask).

## AM43xx: HTTP operation routing

### `AM4320` {#am4320}

**Status:** emitted. **Severity:** error.

**Meaning.** A mapped HTTP action specified `operation: "<operationId>"`, and no attached OpenAPI spec on the mapping (`spec`/`specs`) or on the node's HTTP client fixtures contains an operation with that id. When available specs declare similar operation ids, the message suggests the closest matches.

**Emitted by.** `@autometa/http/steps` (`validateStaticOperation` and `resolveOperationRoute` in `packages/http/src/steps/routing.ts`).

**Message.**

```text
AM4320: src/packs/orders.http-steps.ts:3: 'I place an order': no operation "creatOrder" in attached OpenAPI specs. Checked: http (cafe-api). Did you mean "createOrder"?
```

**Triggered by.**

```ts title="src/packs/orders.http-steps.ts"
import { defineHttpSteps } from "@autometa/autometa/http/steps";

export const orderSteps = defineHttpSteps("orders", {
  spec: cafeSpec,
  responses: { order: "Place Order" },
  actions: {
    "I place an order": { operation: "creatOrder", storeAs: "order" },
  },
});
```

**Fix.** Correct the `operation` id to match one in the OpenAPI spec (or attach the right spec to the client fixture with `.withSpec(spec)`), or use `request: "POST /orders"` when no spec is attached.

### `AM4321` {#am4321}

**Status:** emitted. **Severity:** error.

**Meaning.** A mapped HTTP action specified `operation: "<operationId>"`, and more than one OpenAPI spec on the mapping or on the node's HTTP client fixtures defines that `operationId`, so the router cannot choose which service client should send the request.

**Emitted by.** `@autometa/http/steps` (`validateStaticOperation` and `resolveOperationRoute` in `packages/http/src/steps/routing.ts`).

**Message.**

```text
AM4321: src/packs/health.http-steps.ts:3: 'I check health': operation "getHealth" matches multiple OpenAPI-backed clients on this node (http (cafe-api), loyaltyApi (loyalty-api)). Disambiguate by attaching pack.with({ http: "<client>" }) or specifying clients: [...].
```

**Triggered by.**

```ts title="src/packs/health.http-steps.ts"
import { defineHttpSteps } from "@autometa/autometa/http/steps";

// Both cafeSpec and loyaltySpec define operationId "getHealth"
export const healthSteps = defineHttpSteps("health", {
  responses: { health: "Check Health" },
  actions: { "I check health": { operation: "getHealth", storeAs: "health" } },
});
// attached on a node providing both `http` (cafeSpec) and `app.loyaltyApi` (loyaltySpec)
```

**Fix.** Target the intended client fixture explicitly when attaching the pack (`pack.with({ http: "loyaltyApi" })`), narrow `clients: ["loyaltyApi"]`, or give each service distinct `operationId` values in its OpenAPI spec.

## AM44xx: OpenAPI specs

`@autometa/openapi` reads a spec, checks it and reports every problem it finds in one pass, each with the file, line and column it is on. All of these are plan-time errors: the spec is loaded before any scenario runs, and an error exits with code `2`. A warning does not change the exit code. With `validate: "warn"` (see [Loading a spec](../api/openapi.md#loading-a-spec)) the findings of `AM4404` to `AM4409` are reported as warnings and the spec still loads.

### `AM4401` {#am4401}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** The spec file cannot be read: it does not exist, or the process may not read it. A file the spec refers to with a relative `$ref` is read the same way.

**Emitted by.** `@autometa/openapi` (`readSource` in `packages/openapi/src/load/source.ts`), through `loadSpec`.

**Message.**

```text
AM4401 specs/cafe.yaml Cannot read the OpenAPI spec (ENOENT).
```

**Triggered by.**

```ts
await loadSpec("specs/cafe.yaml"); // the file is not there
```

**Fix.** Check the path. A relative path is read from the folder you pass as `cwd`, which is the folder you run from by default.

### `AM4402` {#am4402}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** The file is not valid YAML or JSON. The finding names the line and column where the reader gave up.

**Emitted by.** `@autometa/openapi` (`readSource` in `packages/openapi/src/load/source.ts`).

**Message.**

```text
AM4402 specs/cafe.yaml:3:1 Not valid YAML or JSON: Flow sequence in block collection must be sufficiently indented and end with a ].
```

**Triggered by.**

```yaml
openapi: 3.0.3
info: [unclosed
paths: {}
```

**Fix.** Fix the syntax at the line named. The line is where the reader noticed the problem, which can be a line after the mistake.

### `AM4403` {#am4403}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** The document has no `openapi` field, or its version is not one Autometa reads. It reads OpenAPI 3.0.x, 3.1.x and 3.2.x. Swagger 2.0 is planned and not read yet.

**Emitted by.** `@autometa/openapi` (`familyOf` in `packages/openapi/src/load/validate.ts`).

**Message.**

```text
AM4403 specs/old.yaml:1:1 This is a Swagger 2.0 document. Autometa reads OpenAPI 3.0, 3.1 and 3.2 for now; convert it with a tool such as swagger2openapi first.
AM4403 specs/new.yaml:1:1 OpenAPI version "3.3.0" is not supported. Autometa reads 3.0.x, 3.1.x and 3.2.x for now.
```

**Triggered by.**

```yaml
swagger: '2.0'
info: { title: Old cafe API, version: '1' }
paths: {}
```

**Fix.** Convert a Swagger 2.0 document to OpenAPI 3.0, 3.1 or 3.2 with a converter, or wait for the version to be read.

### `AM4404` {#am4404}

**Status:** emitted. **Severity:** error, or warning with `validate: "warn"`. **Exit code:** 2 for an error.

**Meaning.** The spec breaks a rule of the OpenAPI schema for its version: a required field is missing, a value has the wrong type or is not one of the allowed values, or an object has a field the schema does not allow. The check uses the JSON Schema the OpenAPI Initiative publishes, so it finds what any validator finds. One finding is reported for each problem, not one per alternative the schema tried.

**Emitted by.** `@autometa/openapi` (`checkAgainstSchema` in `packages/openapi/src/load/validate.ts`).

**Message.**

```text
AM4404 specs/cafe.yaml:2:1 info is missing the required property "version"
AM4404 specs/cafe.yaml:10:11 paths["/orders/{orderId}"].get.parameters[0].in must be one of: path, query, header, cookie
```

**Triggered by.**

```yaml
openapi: 3.0.3
info:
  title: Cafe ordering API
paths: {}
```

**Fix.** Fix what the message names. The path in the message reads as a path into the document (`paths["/orders"].get.parameters[0]`), and the line points at it. For a spec your team does not own, `validate: "warn"` loads it anyway and keeps the findings as warnings.

### `AM4405` {#am4405}

**Status:** emitted. **Severity:** error, or warning with `validate: "warn"`. **Exit code:** 2 for an error.

**Meaning.** A `$ref` points at something that is not there: a name missing from `components`, or a file with nothing at the fragment. The line is the `$ref`.

**Emitted by.** `@autometa/openapi` (`bundle` in `packages/openapi/src/load/bundle.ts`).

**Message.**

```text
AM4405 specs/cafe.yaml:14:17 Cannot resolve "$ref: #/components/schemas/Order": nothing is there.
```

**Triggered by.**

```yaml
schema:
  $ref: '#/components/schemas/Order'   # components.schemas has no Order
```

**Fix.** Add the missing definition, or correct the name. Names are case-sensitive.

A reference by `$anchor` is reported here too when no schema declares the anchor: `#thing` that nothing in the same file declares, or `./defs.json#thing` when `defs.json` does not declare it, or declares it where no schema can (inside an example, a `default` or an `x-*` entry). The same goes for a `discriminator.mapping` value that names an anchor, and for a `$ref` to an anchor in another file written where a schema is not expected (`'200': { $ref: ./responses.yaml#ok }`): an anchor names a schema.

```text
AM4405 openapi.yaml:9:17 Cannot resolve "$ref: ./defs.json#thing": no schema in /work/specs/defs.json declares that $anchor.
```

Fix it by declaring `$anchor: thing` on the schema, or by correcting the name. A `$ref` can also point at the schema directly with a JSON pointer (`./defs.json#/$defs/thing`). See [anchors across files](../api/openapi.md#anchors-across-files).

### `AM4406` {#am4406}

**Status:** emitted. **Severity:** error, or warning with `validate: "warn"`. **Exit code:** 2 for an error.

**Meaning.** A `$ref` names a remote file (`https://...`). Autometa reads local files only: a run's result should not depend on the network or on a moving target, and following remote references from an untrusted spec is a risk of its own.

**Emitted by.** `@autometa/openapi` (`bundle` in `packages/openapi/src/load/bundle.ts`).

**Message.**

```text
AM4406 specs/cafe.yaml:29:17 Cannot follow the remote reference "https://example.com/schemas/order.json": Autometa reads local files only. Save the file next to the spec and reference it by a relative path.
```

**Triggered by.**

```yaml
schema:
  $ref: https://example.com/schemas/order.json
```

**Fix.** Save the file next to the spec and reference it by a relative path.

### `AM4407` {#am4407}

**Status:** emitted. **Severity:** error, or warning with `validate: "warn"`. **Exit code:** 2 for an error.

**Meaning.** Two operations have the same `operationId`. OpenAPI requires ids to be unique, and Autometa names generated code and looks operations up by id. The line is the second use.

**Emitted by.** `@autometa/openapi` (`buildModel` in `packages/openapi/src/model.ts`).

**Message.**

```text
AM4407 specs/cafe.yaml:22:7 operationId "getOrder" is used by GET /orders/{orderId} and by GET /orders; ids must be unique.
```

**Triggered by.** Two operations with `operationId: getOrder`. A path item that several paths refer to with `$ref` repeats its ids as well.

**Fix.** Rename one of them.

### `AM4408` {#am4408}

**Status:** emitted. **Severity:** warning. **Exit code:** 0.

**Meaning.** An operation has no `operationId`, so Autometa derived one from its method and path: `get /orders/{orderId}` is `getOrdersByOrderId`. The name works, but it changes when the path does. The warnings are in `spec.diagnostics` and are listed with a spec's other findings.

**Emitted by.** `@autometa/openapi` (`buildModel` in `packages/openapi/src/model.ts`).

**Message.**

```text
AM4408 specs/cafe.yaml:115:5 GET /customers/{customerId}/orders has no operationId; using "getCustomersByCustomerIdOrders". Add an operationId to keep the name stable.
```

**Triggered by.** An operation with no `operationId`.

**Fix.** Add an `operationId` to the operation.

### `AM4409` {#am4409}

**Status:** emitted. **Severity:** error, or warning with `validate: "warn"`. **Exit code:** 2 for an error.

**Meaning.** A path template and its path parameters disagree: the path has a `{name}` segment with no path parameter of that name, or an operation declares a path parameter that is not in the path. Path parameters from the path item and from the operation are read together.

**Emitted by.** `@autometa/openapi` (`buildModel` in `packages/openapi/src/model.ts`).

**Message.**

```text
AM4409 specs/cafe.yaml:6:5 GET /orders/{orderId} has a {orderId} segment but no path parameter named "orderId".
AM4409 specs/cafe.yaml:6:5 GET /orders declares the path parameter "orderId", which is not in the path.
```

**Triggered by.** `/orders/{orderId}` with no `in: path` parameter named `orderId`.

**Fix.** Declare the parameter (`in: path`, `required: true`), or remove it, so the template and the parameters agree.

### `AM4410` {#am4410}

**Status:** emitted. **Severity:** error. **Exit code:** 1 (the check failed; the spec itself is fine).

**Meaning.** The generated files do not match what the spec produces now. A file is missing, its text differs, or it is left over from an earlier run and the spec no longer produces it. This is the drift check: commit the regenerated files, or fix the spec change that was not meant.

**Emitted by.** `@autometa/openapi/generate` (`driftDiagnostics` in `packages/openapi/src/generate/files.ts`).

**Message.**

```text
AM4410 src/generated/openapi/cafe/types.ts This generated file is out of date with the spec. Run "pnpm exec autometa generate openapi" to update it.
AM4410 src/generated/openapi/cafe/operations.ts This generated file is left over: the spec no longer produces it. Run "pnpm exec autometa generate openapi" to remove it.
```

**Triggered by.** Editing `specs/cafe.yaml` (an operation, a schema, even the line an operation is on) without regenerating, then checking.

**Fix.** Regenerate and commit the result. A file that does not start with the `@generated by autometa` line is never reported as left over and never deleted, so hand-written files can live in the same folder. If one has the name of a file the generator writes, that is [AM4415](#am4415).

### `AM4411` {#am4411}

**Status:** emitted. **Severity:** error. **Exit code:** 2 (a `SpecError`).

**Meaning.** `autometa generate openapi` has no spec to generate: the config has no `openapi.specs`, or a name given on the command line is not one of them.

**Emitted by.** `@autometa/openapi/runner` (`runGenerateOpenapi` in `packages/openapi/src/runner/index.ts`).

**Message.**

```text
AM4411 No OpenAPI specs are configured. Add `openapi: { specs: { cafe: { source: "specs/cafe.yaml" } } }` to the default config.
AM4411 No OpenAPI spec named "cafee" in the config. Configured: cafe, bar.
```

**Triggered by.**

```bash
autometa generate openapi cafee
```

**Fix.** Add the spec to [`openapi.specs`](./configuration.md#openapi-specs), or use a name that is there.

### `AM4412` {#am4412}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** `autometa generate openapi` needs `@autometa/openapi`, an optional peer of `@autometa/cli`, and it is not installed in the project.

**Emitted by.** `@autometa/cli` (`loadOpenapiRunner` in `packages/cli/src/commands/generate.ts`).

**Message.**

```text
AM4412 error: @autometa/openapi is not installed. Add it to the project: pnpm add -D @autometa/openapi
See https://bendat.github.io/autometa/docs/reference/error-codes#am4412
```

**Triggered by.** Running `autometa generate openapi` in a project that does not depend on `@autometa/openapi`.

**Fix.** Install it: `pnpm add -D @autometa/openapi`.

### `AM4413` {#am4413}

**Status:** emitted. **Severity:** error. **Exit code:** 2 (a `SpecError`).

**Meaning.** A JSON Schema dialect other than draft 2020-12 was asked for. Generated schemas check values with the spec's own JSON Schema, which is 2020-12 in an OpenAPI 3.1 spec (and in a 3.0 spec once it is upgraded), so that is the only dialect they can promise. Two places raise it: the generator, for a spec whose `jsonSchemaDialect` names another dialect, and a generated schema's Standard JSON Schema converter, when it is asked for a target other than `draft-2020-12`.

**Emitted by.** `@autometa/openapi/generate` (`generateOpenapi`) and `@autometa/openapi` (`schemaFor`).

**Message.**

```text
AM4413 specs/legacy.yaml sets jsonSchemaDialect to "http://json-schema.org/draft-07/schema#". Generated schemas use JSON Schema draft 2020-12, so only that dialect is supported.
AM4413 JSON Schema target "draft-07" is not supported. The schemas come from an OpenAPI 3.1 spec, so only "draft-2020-12" is available.
```

**Triggered by.**

```ts
schemas.Order["~standard"].jsonSchema.output({ target: "draft-07" });
```

**Fix.** Ask for `target: "draft-2020-12"`. For a spec on another dialect, move its schemas to 2020-12, or leave `jsonSchemaDialect` out.

### `AM4414` {#am4414}

**Status:** emitted. **Severity:** error. **Exit code:** 2 (a `SpecError`).

**Meaning.** `spec.operation(id)` was called with an `operationId` the spec does not have. The message lists the nearest ids.

**Emitted by.** `@autometa/openapi` (`SpecHandle.operation` in `packages/openapi/src/spec.ts`).

**Message.**

```text
AM4414 No operation "getOrders" in cafe. Did you mean getOrder?
```

**Triggered by.**

```ts
(await loadSpec("specs/cafe.yaml")).operation("getOrders");
```

**Fix.** Use an id the spec has; `spec.ids` lists them.

### `AM4415` {#am4415}

**Status:** emitted. **Severity:** error. **Exit code:** 2 when generating (a `SpecError`); 1 under `--check`, with the other drift findings.

**Meaning.** A file the generator would write (`index.ts`, `types.ts`, `schemas.ts` or `spec.ts`) already exists in the output folder and does not start with the `@generated by autometa` line, so it is hand-written. The generator never overwrites such a file. Nothing is written for any spec in the run.

**Emitted by.** `@autometa/openapi/generate` (`writeGenerated` and `driftDiagnostics` in `packages/openapi/src/generate/files.ts`).

**Message.**

```text
AM4415 src/generated/openapi/cafe/types.ts This file is not generated (it does not start with the "@generated by autometa" line), so it is not overwritten. Move or rename it, or delete it if the generator should own it.
```

**Triggered by.** A hand-written `src/generated/openapi/cafe/types.ts`, then `autometa generate openapi`.

**Fix.** Move the file out of the generated folder, or delete it if the generator should own that name.

### `AM4416` {#am4416}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** An `openapi.specs` entry has no `source` once the environment is merged into the default config: an environment added a spec the default config does not have, and gave only `validate`.

**Emitted by.** `@autometa/config` (`Config.resolve`), a `DiagnosticError` with exit code 2, with the config file added by `@autometa/project`.

**Message.**

```text
AM4416: openapi.specs.extra has no "source". Give the spec file in the default config, or in the environment that adds "extra". (config file: /repo/autometa.config.ts)
```

**Triggered by.** `environments: { staging: { openapi: { specs: { extra: { validate: "warn" } } } } }` with no `extra` in `default`.

**Fix.** Give `source` where the spec is added.

### `AM4417` {#am4417}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** Two spec names would generate into the same folder on a case-insensitive filesystem (Windows, and macOS by default): they differ only by case (`cafe` and `Cafe`), or by trailing dots (`cafe` and `cafe.`). The second would overwrite the first.

**Emitted by.** `@autometa/config` (the `openapi` schema, and the merge of an environment into the default), and `@autometa/openapi/runner` (`runGenerateOpenapi`).

**Message.**

```text
AM4417: The OpenAPI specs "cafe" and "Cafe" would generate into the same folder on a case-insensitive filesystem. Give them names that differ by more than case.
```

**Triggered by.** `openapi: { specs: { cafe: { source: "a.yaml" }, Cafe: { source: "b.yaml" } } }`.

**Fix.** Rename one spec.

### `AM4418` {#am4418}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** `autometa coverage openapi` could not use a run stream: no `--messages` was given, a file is not there or is empty, or a line of it is not a Cucumber Messages envelope. The command stops instead of measuring half a stream, because a coverage report that looks complete but is not would hide untested operations.

**Emitted by.** `@autometa/openapi/runner` (`runCoverageOpenapi`, `readExchanges`).

**Message.**

```text
AM4418 reports/run.ndjson:42 is not JSON. A run stream (--format messages:<file>) has one Cucumber Messages envelope per line.
AM4418 Cannot read reports/run.ndjson (ENOENT). Write a run stream with: autometa run --format messages:reports/run.ndjson
```

**Triggered by.** `autometa coverage openapi --messages reports/run.ndjson` when the file does not exist, is empty, or was cut off in the middle of a line.

**Fix.** Write the stream with `autometa run --format messages:reports/run.ndjson` and pass that path. For shards, pass every shard's file.

### `AM4419` {#am4419}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** An option of `autometa coverage openapi` cannot be used: a `--threshold` that is not `<measure>=<percent>` (the measures are `operations` and `statuses`, the percent is 0 to 100), or a `--fail-on` name the command does not know.

**Emitted by.** `@autometa/openapi/runner` (`parseGate`).

**Message.**

```text
AM4419 "operations=lots" is not a threshold. Use <measure>=<percent>, with a measure of operations or statuses and a percent from 0 to 100, for example operations=80.
AM4419 "deprecated-used" is not something --fail-on can name. Use undocumented-operation, undeclared-status, ambiguous-match.
```

**Triggered by.** `autometa coverage openapi --messages run.ndjson --threshold operations=lots`.

**Fix.** Use `--threshold operations=80` and one of `undocumented-operation`, `undeclared-status` or `ambiguous-match` for `--fail-on`.

## AM45xx: mapped HTTP steps

### `AM4501` {#am4501}

**Status:** emitted. **Severity:** error. **Exit code:** `3` (the mapping is declared while its file loads, so `autometa verify`, `steps`, the preflight and the standalone runtime report it under this code, not [AM1109](#am1109): see [a diagnostic thrown while a file loads](#a-diagnostic-thrown-while-a-file-loads)).

**Meaning.** A `defineHttpSteps(...)` mapping configuration is invalid: a missing/empty pack name or `responses` map, an action without an unambiguous target (`request`, `operation`, or `call`), a missing client fixture on the running world, an unknown `storeAs`/`response` slot key, or an unsafe path segment such as `__proto__`. A key that the declaration or its options object does not take (a typo such as `suceeds`, or `steps`, which a mapping has no key for) is refused the same way, with the nearest key it could mean and the keys the object takes. See [the keys each declaration takes](../api/http-steps.md#declarations). The `functions` option is refused the same way when it is not an object of functions, when a name cannot be written in a placeholder, or when a name is one of the built-in functions (`json`, `parseJson`, `base64`, `base64url`, `decodeBase64`, `urlencode`, `gzip`, `file`), which no project may redeclare.

**Emitted by.** `@autometa/http/steps` (`packages/http/src/steps/`).

**Message.**

```text
AM4501: src/packs/orders.http-steps.ts:3: 'I place an order': an action must specify exactly one of "request", "operation", or "call".
```

The text before the entry is where the project called `defineHttpSteps(...)`: the mapping file, relative to the project root, and the line of the call. It is never a line of `@autometa/http`, whether the package runs from a workspace, a build or `node_modules`. The entry is named in the message.

**Triggered by.**

```ts title="src/packs/orders.http-steps.ts"
import { defineHttpSteps } from "@autometa/autometa/http/steps";

export const orderSteps = defineHttpSteps("orders", {
  responses: { order: "Place Order" },
  actions: {
    "I place an order": { storeAs: "order" },
  },
});
```

**Unknown key.** A key the object does not take is refused when the mapping loads, with every such key in the order written:

```text
AM4501: src/packs/orders.http-steps.ts:6: 'I place an order': unknown key "suceeds" in an action. Did you mean "succeeds"? An action takes: args, keyword, request, operation, path, query, headers, withoutHeaders, body, envelope, message, attributes, table, returns, succeeds, fails, mustSucceed and storeAs.
```

Before the change this key was ignored, so `suceeds: 201` ran the action with the default status and passed. A `call` action takes `args`, `keyword`, `call`, `table`, `succeeds`, `fails`, `mustSucceed` and `storeAs`: a request key beside `call` is refused with a sentence that says why.

**A function that is already built in.** A name in `functions` may not be one the package ships, so a feature reads the same in every project:

```text
AM4501: src/packs/orders.http-steps.ts:3: defineHttpSteps("orders"): function "json" is built in and cannot be redeclared. Built-in functions are json, parseJson, base64, base64url, decodeBase64, urlencode, gzip, file.
```

**Fix.** Fix the reported key in the mapping definition or check that the node provides the required HTTP fixture (or `.with({ http: "<fixtureName>" })`). Give a custom function a name that is not a built-in.

### `AM4502` {#am4502}

**Status:** emitted. **Severity:** error.

**Meaning.** A template placeholder `#(...)` references an unknown argument or response key, references `#(env.KEY)` where `KEY` is not declared on the node it is attached to, or a route parameter `{var}` in `request` / `operation` has no value in `path` or step `args`. A placeholder that calls a function the package and the pack do not have is this code too, with the nearest function name, and so is a placeholder that cannot be read: a call that is never closed, a stray `)`, a quote that is never closed, an empty argument, or a `#(` with no `)`. Such a placeholder is never sent as literal text.

**Emitted by.** `@autometa/http/steps` (`packages/http/src/steps/templates.ts` and `define-http-steps.ts`).

**Message.**

```text
AM4502: src/packs/orders.http-steps.ts:3: 'I look up the order': route "/orders/{id}" has parameter {id}, which has no value. Add "path: { id: ... }" or include "id" in args.
```

**Triggered by.**

```ts title="src/packs/orders.http-steps.ts"
import { defineHttpSteps } from "@autometa/autometa/http/steps";

export const orderSteps = defineHttpSteps("orders", {
  responses: { lookup: "Fetch Order" },
  actions: {
    "I look up the order": { request: "GET /orders/{id}", storeAs: "lookup" },
  },
});
```

**An unknown function.** A mapping checks the functions of its templates when it loads; the technical steps check them when the step runs:

```text
AM4502: src/packs/orders.http-steps.ts:3: 'I send a message': unknown function "bas64" in "#(bas64('x'))". Built-in functions: json, parseJson, base64, base64url, decodeBase64, urlencode, gzip, file; declared by the pack: none. Did you mean "base64"?
```

**A placeholder that cannot be read.**

```text
AM4502: 'the header {string} is {string}': malformed placeholder "#(base64(json(change))": the call is never closed. Write a path such as "#(order.data.ticket)" or a call such as "#(base64(json(change)))", or "\#(" for a literal "#(".
```

**Fix.** Declare every route `{var}` in `path` or `args`, fix misspelled `#(...)` roots, and ensure every `#(env.KEY)` key exists in the attaching node's `env`. Fix the name of a function, declare your own in the pack's `functions` option, or close the call. Write `\#(` for text that holds a literal `#(`.

### `AM4503` {#am4503}

**Status:** emitted. **Severity:** error.

**Meaning.** At runtime, a `#(...)` placeholder resolved to `undefined` or pointed to a field missing from a stored response, step table, docString, or env (for example trying to read `#(order.data.ticket)` after the `POST` call returned `409`). Mapped steps never silently substitute `undefined`.

**Emitted by.** `@autometa/http/steps` (`packages/http/src/steps/templates.ts` and `routing.ts`).

**Message.**

```text
AM4503: order.data.ticket is missing: the 'Place Order' exchange returned 409 (made by "When I place an order for "Flat White"").
```

**Triggered by.** Reading `#(order.data.ticket)` when the prior `'Place Order'` response body has no `ticket` field.

**Fix.** Ensure the preceding request succeeded with the expected payload shape before reading fields from its response slot.

### `AM4504` {#am4504}

**Status:** emitted. **Severity:** error.

**Meaning.** A fuzzy marker string starting with `#` in an expected payload or table is invalid: an unknown marker typo (e.g. `#uid`), an invalid `#regex` pattern, an unknown `#schema` name, an unknown `#<nodeMatcher>`, an async node matcher used inside a synchronous expected payload, or a `#?` JavaScript predicate (which is disallowed by design).

**Emitted by.** `@autometa/http/steps` (`packages/http/src/steps/markers.ts` and `define-http-steps.ts`).

**Message.**

```text
AM4504: 'the order is accepted': "#uid" is not a valid marker. Did you mean "#uuid"? Use "\#" for a literal leading "#".
```

**Triggered by.**

```ts
checks: {
  "the order is accepted": { response: "order", contains: { id: "#uid" } },
}
```

**Fix.** Use a valid marker (`#uuid`, `#string`, `#number`, `#boolean`, `#array`, `#object`, `#notnull`, `#null`, `#email`, `#url`, `#json`, `#ignore`, `#present`, `#notpresent`, `#regex ...`, `#[]`, `##...`, `#schema Name`, or `#<nodeMatcher>`), escape literal `#` values as `\\#`, or move arbitrary predicates to a `check` escape / `defineMatcher`.

### `AM4505` {#am4505}

**Status:** emitted. **Severity:** error.

**Meaning.** A Gherkin data table, docString, or payload file could not be read, parsed, or converted for the step: `#(table)` or `#(docString)` was referenced when the step has none, a docString or table was missing or provided twice where only one is allowed, a `json` docString or `.json` file contains invalid JSON, a file passed to `Given the request body is the file {string}` could not be read, or a typed table cell (`int`, `float`, `boolean`, `json`, or custom parameter type) did not parse strictly.

**Emitted by.** `@autometa/http/steps` (`packages/http/src/steps/tables.ts`, `templates.ts`, `define-http-steps.ts`, and `http-steps.ts`).

**Message.**

```text
AM4505: 'I place an order': column "shots" expects int, got "two".
```

**Triggered by.**

```gherkin
When a barista submits an order for "latte"
  | shots | two |
```

**Fix.** Supply a valid Gherkin table or `json` docString matching the declared column types, or fix the `table.types` configuration in the mapping.

### `AM4506` {#am4506}

**Status:** emitted. **Severity:** error.

**Meaning.** A status expectation is not valid. Either a status code, status class, range, or RFC reason name in `status`, `succeeds`, `fails`, `returns`, or `{statusCode}` is invalid or unrecognized, or the verb of an outcome step disagrees with its status: `succeeded with` a status of 400 or above, or `failed with` a status below 400. A redirect (3xx) is a success. The verb is checked when the step runs, whatever the service answered.

**Emitted by.** `@autometa/http/steps` (`packages/http/src/steps/status.ts` and `define-http-steps.ts`).

**Message.**

```text
AM4506: outcome for "Place Order": unknown HTTP status "Acceptd". Did you mean "Accepted"?
```

**Triggered by.**

```gherkin
Then my "Place Order" request succeeded with "Acceptd"
```

**Fix.** Use an integer code (`100`–`599`), status class (`"1xx"`–`"5xx"`), valid range `{ min, max }`, or standard HTTP status name such as `"Created"`, `"Accepted"`, or `"Conflict"`.

**Verb disagrees with status.** The message names the status and the verb that fits it:

```text
AM4506: my "Place Order" request succeeded with "Bad Request": 400 (Bad Request) is not a success status. Write: my "Place Order" request failed with "Bad Request"
```

**Triggered by.**

```gherkin
Then my "Place Order" request succeeded with "Bad Request"
```

**Fix.** Write `failed with` for a status of 400 or above, and `succeeded with` for one below 400. A class is judged by its class: `succeeded with "4xx"` is refused, and `failed with "4xx"` is accepted. See [Map business phrases to HTTP calls, section 5](../../how-to/http-and-apis/mapped-http-steps.md#5-generic-outcomes-httpoutcomesteps-and-migration-aid).

### `AM4507` {#am4507}

**Status:** emitted. **Severity:** error.

**Meaning.** A generic outcome step (`my "{response}" request succeeded` or `failed`) named a response phrase that does not match any `response(...)` slot on the scenario's node chain or attached step packs.

**Emitted by.** `@autometa/http/steps` (`httpOutcomeSteps` in `packages/http/src/steps/define-http-steps.ts`).

**Message.**

```text
AM4507: unknown response phrase "Place Ordr" on node "api/mapped". Declared response phrases: "Check Loyalty Card", "Place Order". Did you mean "Place Order"?
```

**Triggered by.**

```gherkin
Then my "Place Ordr" request succeeded
```

**Fix.** Use the exact response phrase declared in `defineHttpSteps(..., { responses: { ... } })` or `response("...")` on the node.

### `AM4508` {#am4508}

**Status:** emitted. **Severity:** error.

**Meaning.** A technical step about a message (`the message is:`, `the message attributes are:`, `the message at {string} contains:`, and the others) ran on an `httpSteps` pack that has no `envelope`. The steps are always registered, so the failure says what to add instead of the step being undefined.

**Emitted by.** `@autometa/http/steps` (`httpSteps` in `packages/http/src/steps/http-steps.ts`).

**Message.**

```text
AM4508: 'the message is:': this step needs an envelope, and the pack "http-steps" has none. Give it one where it is attached, such as use: [httpSteps.with({ envelope: pubsubPush({ subscription: "projects/my-project/subscriptions/my-subscription" }) })].
```

**Triggered by.**

```gherkin
Given the message is:
  """
  { "id": 7 }
  """
```

**Fix.** Attach the pack with the envelope the service is delivered messages in ([messages in envelopes](../../how-to/http-and-apis/technical-http-steps.md#messages-in-envelopes)), or send the body as written with `the request body is:`. A mapped action or check with a `message` and no envelope is refused when the mapping loads, as [`AM4501`](#am4501).

### `AM4509` {#am4509}

**Status:** emitted. **Severity:** error.

**Meaning.** An envelope could not read a delivery, or could not write a message. On `unwrap`, the delivery is not the shape the envelope reads; on `wrap`, the message has something the envelope cannot carry (a CloudEvents extension attribute with an invalid name, a Debezium change with an `op` Debezium does not write).

**Emitted by.** `@autometa/http/envelopes` (`EnvelopeError`, `packages/http/src/envelopes/errors.ts`), by the shipped envelopes and by any envelope that throws it.

**Message.**

```text
AM4509: the delivery is not a pubsub-push message: expected a push body ({ message, subscription }), a bare message ({ data, attributes }) or a pull answer ({ ackId, message }), found an object with the keys specversion, id, type, source, data.
```

On `wrap`:

```text
AM4509: the message cannot be wrapped as a cloudevents-binary message: the attribute "Tenant-Id" is not a CloudEvents extension name (lower-case letters and digits only).
```

**Triggered by.**

```ts
pubsubPush({ subscription }).unwrap({ body: cloudEventBody });
cloudEvents.binary({ type, source }).wrap({ payload, attributes: { "Tenant-Id": "acme" } });
```

**Fix.** Use the envelope that matches what the service sends, or compare the keys the message names with the delivery. With nested envelopes, the message names the layer that did not fit. For a CloudEvents attribute, use lower-case letters and digits (`tenantid`).

### `AM4510` {#am4510}

**Status:** emitted. **Severity:** error.

**Meaning.** A function in a placeholder threw, or was given what it cannot work on. The message names the step, the function, the placeholder it was written in and what went wrong, with the type of the value when that is the problem. The same code covers a function called with the wrong number of arguments, a function that makes bytes where text is wanted (a longer string cannot hold the bytes of `gzip(...)`), a function of your own that answers with a promise (a function in a placeholder is synchronous), a `file('name')` whose name leaves the payload folder, and a payload file that includes itself.

**Emitted by.** `@autometa/http/steps` (`packages/http/src/steps/templates.ts`, `functions.ts` and `payload-files.ts`).

**Message.**

```text
AM4510: 'the request body is:': function "base64" failed in "#(base64(order.data))": base64 was given an object; write base64(json(...)) for a value that is not text.
```

**Triggered by.**

```gherkin
Given the request body is:
  """
  #(base64(order.data))
  """
```

**Fix.** Give the function what it takes. `base64` encodes text or bytes, never an object: write `#(base64(json(order.data)))`. `parseJson` needs JSON text, and the message shows how the text starts (masked, when it holds a secret). Put bytes inside `base64(...)` before they go into text. A function of your own that throws is fixed in its own code: the message carries what it threw, and the error keeps the original as its cause.

## AM5xxx: assertions and test quality

### `AM5001` {#am5001}

**Status:** emitted. **Severity:** error. **Exit code:** 1 (the step or hook fails).

**Meaning.** An async assertion (`resolves`, `rejects` or `eventually`, or an `ensure.all` block that returns a promise because an asynchronous custom matcher started in it) was created in a step or a hook but not awaited. It could not fail that step or hook, so it fails for it instead of passing silently.

**Emitted by.** `@autometa/assertions` (the code is `UNAWAITED_ASSERTION_CODE`, `packages/assertions/src/async/tracking.ts:10`, carried by `UnawaitedAssertionError` at `:28`).

**Message.**

```text
UnawaitedAssertionError: AM5001: un-awaited assertion 'eventually.toMatchObject' at src/steps/refund.steps.ts:42
```

**Triggered by.**

```ts
Then("the repair is recorded", async () => {
  ensure(repairs.latest()).eventually.toMatchObject({ status: "done" }); // not awaited
});
```

**Fix.** Await it: `await ensure(...).eventually.toMatchObject(...)`. See [Async assertions](../api/assertions.md).

### `AM5002` {#am5002}

**Status:** emitted. **Severity:** error. **Exit code:** 3 when it is thrown while a project file loads.

**Meaning.** A matcher given to `extendEnsure` cannot be added to `ensure`: its name belongs to the chain (a member the engine uses itself, such as `not`, `value`, `tap`, `resolves`, `then`, or an internal such as `fail` or `state`), or it is not a function. It is refused when the extension is made, so a matcher that would quietly change what the chain does never runs. A suite-tree node that declares such a name fails earlier, with [AM2502](#am2502).

**Emitted by.** `@autometa/assertions` (`MatcherDefinitionError`, code `INVALID_MATCHER_CODE`, `packages/assertions/src/matcher-error.ts`).

**Message.**

```text
MatcherDefinitionError: AM5002: the matcher "fail" cannot be added to ensure: the name belongs to the chain (it is a member the engine uses itself). Pick another name; the public matchers (`toBe`, ...) may be replaced.
```

**Triggered by.**

```ts
import { extendEnsure } from "@autometa/assertions";

extendEnsure({ matchers: { fail: () => undefined } });   // AM5002
```

**Fix.** Pick another name. A built-in matcher (`toBe`, `toEqual`, ...) may be replaced; the names that cannot be taken are `reservedMatcherNames()`.

### `AM5003` {#am5003}

**Status:** emitted. **Severity:** error. **Exit code:** 1.

**Meaning.** A promise nobody awaited or caught rejected, or an error was thrown in a callback (a timer, an event listener) with nothing to catch it, during a standalone run. No step or hook was waiting for it, so no scenario is failed by it: the scenarios keep their results, the run fails, and each one is listed after the summary line. It is the standalone runtime's answer to what Vitest reports as an unhandled rejection or an uncaught exception. An assertion nobody awaited is [AM5001](#am5001), which does fail the step or hook.

**Emitted by.** `@autometa/cli` (`packages/cli/src/runtime/late-errors.ts`).

**Message.**

```text
Environment: default | Total: 2 | Passed: 2 | Duration: 32 ms | Errors: 1
✗ AM5003: A promise rejected and nothing handled it: Error: the receipt was lost
    raised at src/suite.ts:13
    surfaced during "Orders › an order is taken" (where Node noticed it, which is not always what caused it)
    Await the promise, return it from the step or hook that makes it, or catch it where it is made.
```

`raised at` is the first line of the project's own in the error's stack, and is left out for a value with no stack (`Promise.reject("no")`). `surfaced during` names the scenario that was running when Node noticed the rejection. A promise can reject long after the scenario that made it has ended, so read it as a place to start, not as the cause. Outside a scenario (a run hook, the loading of a file) it says `surfaced while no scenario was running`. With `--format messages`, `testRunFinished` is `success: false` and its `message` holds each one. Registered secrets are masked.

**Triggered by.**

```ts
Given("an order is placed", () => {
  void printReceipt(); // not awaited: it rejects with nothing to hear it
});
```

```ts
Given("the till is listening", () => {
  setTimeout(() => {
    throw new Error("the till was dropped"); // thrown in a callback: no step is waiting on it
  }, 100);
});
```

**Fix.** Await the promise, or return it from the step, so that the step fails with its error. In a callback, do not throw: reject the promise the step waits for.

A rejection that comes after the summary, from a timer the run did not wait for, is written with the line `It surfaced after the run's summary, which does not count it.`, and the command still exits `1`. A callback that throws can also leave a step waiting for what it would have done; see [the limits of the standalone runtime](../../how-to/running/standalone.md#limits).

## AM7xxx: test integrity

### `AM7001` {#am7001}

**Status:** emitted. **Severity:** error. **Exit code:** `2`, from every command that loads the project (`run`, `verify`, `steps`, `list`, `coverage`, `generate`). A host started directly (`vitest run`, `jest`, `playwright test`) fails the feature's load with it.

**Meaning.** The [quarantine file](./quarantine.md), `autometa.quarantine.json` in the project root, is not valid. Every way it can be wrong is this one code, and every finding of one run is reported together, each with the index of the entry it is about (`details.entry` in a JSON document) when it is about one: the text is not JSON, or is not an object with `version: 1` and an `entries` array; a key the schema does not have, at the top or in an entry; an entry without `reason`, `owner` or `since`, or one whose value is not a non-empty string; a date that is not a real `YYYY-MM-DD`; `expires` before `since`; `since` in the future; an entry that names its scenario by `id` together with `feature`, `rule` or `scenario`, by neither, or by `feature` without `scenario`; an `example` that is not a non-empty object of strings.

**Emitted by.** `parseQuarantine` in `@autometa/project/pure`, called by `loadProject` and `loadProjectSync`, which throw the findings as one `ProjectError`.

**Message.**

```text
AM7001 error: autometa.quarantine.json, entries[1]: "since" must be a date written YYYY-MM-DD, not "soon". (autometa.quarantine.json)
AM7001 error: autometa.quarantine.json, entries[2]: "owner" is required. (autometa.quarantine.json)
```

**Triggered by.**

```json title="autometa.quarantine.json"
{
  "version": 1,
  "entries": [
    { "id": "checkout-17", "reason": "Rounding differs on staging", "owner": "payments-team", "since": "2026-12-01" },
    { "id": "checkout-18", "reason": "Rounding differs on staging", "owner": "payments-team", "since": "soon" },
    { "id": "checkout-19", "reason": "Rounding differs on staging", "since": "2026-12-01" }
  ]
}
```

**Fix.** Correct each entry the message names: the [reference](./quarantine.md#the-keys) lists every key and what it takes.

### `AM7002` {#am7002}

**Status:** emitted. **Severity:** error. **Exit code:** `4` from `autometa verify`. The [preflight](./cli.md#the-preflight) of `autometa run` prints it and the run goes on (the scenario runs as any other), unless `--strict`, which stops the run with `4`.

**Meaning.** A [quarantine](./quarantine.md) entry has expired: its `expires` date is before today (UTC). An entry holds through its `expires` day, so it expires the day after. An expired entry holds nothing, so what it was for is a failing scenario again. It is an error because the date is a promise that the scenario would be fixed or the entry reviewed by then.

**Emitted by.** `planProject` in `@autometa/project`, from the model's `quarantine` (`matchQuarantine`). Reported for the whole project, whatever the selection.

**Message.**

```text
AM7002 error: autometa.quarantine.json, entries[0]: the entry for features/checkout/refunds.feature, "Refund a split payment" expired on 2026-12-01, so it holds nothing and the scenario runs as any other. Owner: payments-team, since 2026-11-10. Reason: The refund service answers 500 for split payments.
    Fix the scenario and remove the entry, or move "expires" later if the work is still going on. (autometa.quarantine.json)
```

**Triggered by.**

```json title="autometa.quarantine.json"
{
  "version": 1,
  "entries": [
    {
      "feature": "features/checkout/refunds.feature",
      "scenario": "Refund a split payment",
      "reason": "The refund service answers 500 for split payments",
      "owner": "payments-team",
      "since": "2026-11-10",
      "expires": "2026-12-01"
    }
  ]
}
```

on any day after 2026-12-01.

**Fix.** Fix the scenario and delete the entry. If the work is still going on, move `expires` later, which is a decision someone reviews in the file's history.

### `AM7003` {#am7003}

**Status:** emitted. **Severity:** warning. **Exit code:** `0`, or `4` under `--strict` (`verify`, `steps` and the preflight of `run`).

**Meaning.** A [quarantine](./quarantine.md) entry matches no scenario of the project. The usual cause is a rename: a scenario that was quarantined by its name was renamed or moved to another file, so its entry stopped matching and the scenario now fails the run. The other cause is debt: the scenario was deleted, or fixed, and the entry was forgotten. An entry that picks rows with `example` and no row has those cells matches no scenario either. It is a warning, because the dangerous case is already loud (the renamed scenario fails the run), and `--strict` turns the leftover into a failure.

**Emitted by.** `planProject` in `@autometa/project`, from the model's `quarantine`. Checked against every scenario of the project, whatever the selection.

**Message.**

```text
AM7003 warning: autometa.quarantine.json, entries[0]: the entry for features/checkout/refunds.feature, "Refund in two parts" matches no scenario. Owner: payments-team, since 2026-12-01. Reason: The refund service answers 500.
    If the scenario was renamed or moved, correct the entry (or tag the scenario with @id:<value> and name it by id); if it was deleted or fixed, remove the entry. (autometa.quarantine.json)
```

**Triggered by.** An entry whose scenario is called something else in the feature file:

```json title="autometa.quarantine.json"
{
  "version": 1,
  "entries": [
    {
      "feature": "features/checkout/refunds.feature",
      "scenario": "Refund in two parts",
      "reason": "The refund service answers 500",
      "owner": "payments-team",
      "since": "2026-12-01"
    }
  ]
}
```

**Fix.** Correct the entry's `feature`, `scenario` or `rule`, or tag the scenario `@id:refund-split` and name it by `"id": "refund-split"`, which survives a rename. If the scenario is gone or fixed, remove the entry.

### `AM7004` {#am7004}

**Status:** emitted. **Severity:** error. **Exit code:** as [AM7002](#am7002): `4` from `autometa verify`, printed by the preflight with the run going on, and `4` under `--strict`.

**Meaning.** A [quarantine](./quarantine.md) entry is not specific enough. It matches more than one scenario (two scenarios of a feature share the name, or an `@id:` tag is on several), or two entries match the same scenario, or the same rows of an outline (an entry for a whole outline and one for a row of it overlap; two entries for different rows do not). Neither entry holds anything, so the scenarios run as any other. Autometa does not pick one: a quarantine that holds a scenario nobody meant is worse than one that holds none.

**Emitted by.** `planProject` in `@autometa/project`, from the model's `quarantine`.

**Message.**

```text
AM7004 error: autometa.quarantine.json, entries[0]: the entry for features/checkout/pay.feature, "Pay twice" holds nothing, because it matches 2 scenarios (features/checkout/pay.feature:30, features/checkout/pay.feature:36). Owner: ana, since 2026-12-10. Reason: Voucher balance is not updated.
    Name one scenario: add "rule", "example" or an @id: tag, or remove the entry that repeats it. (autometa.quarantine.json)
```

**Triggered by.** Two scenarios called `Pay twice`, one under `Rule: Cards` and one under `Rule: Vouchers`, and an entry without `rule`:

```json title="autometa.quarantine.json"
{
  "version": 1,
  "entries": [
    { "feature": "features/checkout/pay.feature", "scenario": "Pay twice", "reason": "Voucher balance is not updated", "owner": "ana", "since": "2026-12-10" }
  ]
}
```

**Fix.** Add `"rule": "Vouchers"`, or tag the scenario `@id:` and name it by id, or narrow an outline with `example`. If two entries name one scenario, remove the one that repeats it.

### `AM7005` {#am7005}

**Status:** emitted. **Severity:** warning, and an error under `--strict`. **Exit code:** `0`; `1` under `--strict` (`AUTOMETA_STRICT=1`), where the scenario fails.

**Meaning.** A scenario that a [quarantine](./quarantine.md) entry names passed first time in every repetition, so the entry holds nothing. A scenario that passed only after a retry is still held: that is a flaky scenario, not a fixed one. The run reports the entry so that it is removed, and does not fail for it, unless it is strict: then the scenario fails with this code, so that a fixed scenario cannot stay in the file.

**Emitted by.** `applyQuarantine` in `@autometa/executor`, when a scenario with an entry ends. The standalone runtime prints it with the scenario and again in the closing list; Vitest, Jest and Playwright write it as a warning line.

**Message.**

```text
AM7005: "the till answers again" passed in every repetition, first time, so its quarantine entry (autometa.quarantine.json, entries[1]) holds nothing. Remove the entry. Owner: till-team, since 2026-01-02, TILL-9. Reason: The till used to answer late. The run is strict (--strict), so a quarantined scenario that passes fails it.
```

Without `--strict` the message ends after the reason, and is a warning.

**Triggered by.** An entry for a scenario that has been fixed:

```json title="autometa.quarantine.json"
{
  "version": 1,
  "entries": [
    {
      "feature": "features/till.feature",
      "scenario": "the till answers again",
      "reason": "The till used to answer late",
      "owner": "till-team",
      "since": "2026-01-02"
    }
  ]
}
```

**Fix.** Remove the entry from `autometa.quarantine.json`. If the scenario passes only now and then, leave the entry: a scenario that fails in any attempt or repetition is held.

## Retired descriptive codes, in detail

Each of these is the section of a code the RC releases emitted. Nothing emits them now; the `AM` code in each section is what replaced them, with the same text (the error messages gain the code and a colon in front).

### `AUTOMETA_DEPRECATED_TAG_*` {#autometa_deprecated_tag}

**Status:** retired. **Severity:** warning (a Node `DeprecationWarning`) (when it was emitted). Replaced by [`AM2402`](#am2402).

**Meaning.** A scenario, rule or feature used the deprecated `@failing` or `@fails` tag. The code was `AUTOMETA_DEPRECATED_TAG_FAILING` or `AUTOMETA_DEPRECATED_TAG_FAILS`, once per tag per process.

**Emitted by.** Nothing. `@autometa/executor` emitted it until it took the number `AM2402`.

**Message.**

```text
(node:1234) [AUTOMETA_DEPRECATED_TAG_FAILING] DeprecationWarning: The @failing tag is deprecated and will be removed in a future major release. It reports a failing scenario as passed. First used by scenario "Checkout" in feature "Cart" (features/cart.feature). Exclude known failures with a tag filter such as "not @known-failure" (--tags or test.tagFilter), or end an unfinished scenario with skip(reason) from the world.
```

**Triggered by.** Nothing in a current release: see [`AM2402`](#am2402).

**Fix.** `AM2402` is no longer a Node `DeprecationWarning`: it is a finding of `autometa verify`, `autometa steps` and the preflight of `autometa run`, with `code: "AM2402"` in their reports. Match it there where you matched `AUTOMETA_DEPRECATED_TAG_*` in `process.on("warning")`. The section of [`AM2402`](#am2402) says what to do about the diagnostic.

### `AUTOMETA_INVALID_DURATION` {#autometa_invalid_duration}

**Status:** retired. **Severity:** error (when it was emitted). Replaced by [`AM1007`](#am1007).

**Meaning.** A timeout given as a string was not a duration. The error was an `InvalidDurationError`, a `TypeError` with this `code`.

**Emitted by.** Nothing. `@autometa/executor` emitted it until it took the number `AM1007`.

**Message.**

```text
Timeout "30sec" of "When the nightly report is generated" is not a duration: use a number of milliseconds or a string such as '500ms', '30s', '2m' or '1h'
```

**Triggered by.** Nothing in a current release: see [`AM1007`](#am1007).

**Fix.** Match `AM1007` where you matched `AUTOMETA_INVALID_DURATION`, for example `error.code === "AM1007"` or `warning.code === "AM1007"`. The section of [`AM1007`](#am1007) says what to do about the diagnostic.

### `AUTOMETA_LISTENER_FAILED` {#autometa_listener_failed}

**Status:** retired. **Severity:** warning (a Node warning, once per listener) (when it was emitted). Replaced by [`AM3101`](#am3101).

**Meaning.** A test listener threw or rejected while handling an event, and the failure was isolated.

**Emitted by.** Nothing. `@autometa/events` emitted it until it took the number `AM3101`.

**Message.**

```text
(node:1234) [AUTOMETA_LISTENER_FAILED] Warning: Listener testrail threw while handling "scenario.completed" in scenario "Checkout" of feature "Cart" (features/cart.feature): connect ECONNREFUSED. The error was isolated and the run continues; further errors from this listener are not warned about again. Register it with { strict: true } to fail the run instead.
```

**Triggered by.** Nothing in a current release: see [`AM3101`](#am3101).

**Fix.** Match `AM3101` where you matched `AUTOMETA_LISTENER_FAILED`, for example `error.code === "AM3101"` or `warning.code === "AM3101"`. The section of [`AM3101`](#am3101) says what to do about the diagnostic.

### `AUTOMETA_SKIPPED_EVENTS_FAILED` {#autometa_skipped_events_failed}

**Status:** retired. **Severity:** warning (when it was emitted). Replaced by [`AM3102`](#am3102).

**Meaning.** The events of a feature in which no scenario runs could not be delivered.

**Emitted by.** Nothing. `@autometa/executor` emitted it until it took the number `AM3102`.

**Message.**

```text
(node:1234) [AUTOMETA_SKIPPED_EVENTS_FAILED] Warning: Could not deliver the events of feature "Cart" (features/cart.feature), which has no scenario that runs: boom
```

**Triggered by.** Nothing in a current release: see [`AM3102`](#am3102).

**Fix.** Match `AM3102` where you matched `AUTOMETA_SKIPPED_EVENTS_FAILED`, for example `error.code === "AM3102"` or `warning.code === "AM3102"`. The section of [`AM3102`](#am3102) says what to do about the diagnostic.

### `AUTOMETA_COLLECTION_REPORT_FAILED` {#autometa_collection_report_failed}

**Status:** retired. **Severity:** warning (a Node warning) (when it was emitted). Replaced by [`AM3103`](#am3103).

**Meaning.** A callback registered with `onCollected` rejected or threw while the standalone runtime collected features.

**Emitted by.** Nothing. `@autometa/cli` emitted it until it took the number `AM3103`.

**Message.**

```text
(node:1234) [AUTOMETA_COLLECTION_REPORT_FAILED] Warning: The report of feature "Cart" (features/cart.feature) failed while features were collected: boom. The run continues, but the events of that feature may be missing.
```

**Triggered by.** Nothing in a current release: see [`AM3103`](#am3103).

**Fix.** Match `AM3103` where you matched `AUTOMETA_COLLECTION_REPORT_FAILED`, for example `error.code === "AM3103"` or `warning.code === "AM3103"`. The section of [`AM3103`](#am3103) says what to do about the diagnostic.

### `AUTOMETA_MESSAGES_FEATURE_UNREADABLE` {#autometa_messages_feature_unreadable}

**Status:** retired. **Severity:** warning (when it was emitted). Replaced by [`AM3105`](#am3105).

**Meaning.** The Messages writer could not read a feature file.

**Emitted by.** Nothing. `@autometa/messages` emitted it until it took the number `AM3105`.

**Message.**

```text
AUTOMETA_MESSAGES_FEATURE_UNREADABLE: Could not read the feature file "features/ordering.feature"; its scenarios are written without a source or Gherkin document.
```

**Triggered by.** Nothing in a current release: see [`AM3105`](#am3105).

**Fix.** Match `AM3105` where you matched `AUTOMETA_MESSAGES_FEATURE_UNREADABLE`, for example `error.code === "AM3105"` or `warning.code === "AM3105"`. The section of [`AM3105`](#am3105) says what to do about the diagnostic.

### `AUTOMETA_MESSAGES_FINISH_FAILED` {#autometa_messages_finish_failed}

**Status:** retired. **Severity:** warning (when it was emitted). Replaced by [`AM3106`](#am3106).

**Meaning.** The Messages writer could not write the end of its stream or close its sink.

**Emitted by.** Nothing. `@autometa/messages` emitted it until it took the number `AM3106`.

**Message.**

```text
AUTOMETA_MESSAGES_FINISH_FAILED: Could not write the end of the Messages stream "reports/run.ndjson": ENOSPC: no space left on device. The file may be missing its last messages.
```

**Triggered by.** Nothing in a current release: see [`AM3106`](#am3106).

**Fix.** Match `AM3106` where you matched `AUTOMETA_MESSAGES_FINISH_FAILED`, for example `error.code === "AM3106"` or `warning.code === "AM3106"`. The section of [`AM3106`](#am3106) says what to do about the diagnostic.

### `AUTOMETA_DTO_UNSUPPORTED_DECORATOR_TARGET` {#autometa_dto_unsupported_decorator_target}

**Status:** retired. **Severity:** error (when it was emitted). Replaced by [`AM3201`](#am3201).

**Meaning.** A DTO default decorator was put on something other than a public instance field. The error was a `DtoDecoratorError`, a `TypeError` with this `code`.

**Emitted by.** Nothing. `@autometa/dto-builder` emitted it until it took the number `AM3201`.

**Message.**

```text
DTO default decorators cannot decorate static field "count". Builders only set public instance properties.
```

**Triggered by.** Nothing in a current release: see [`AM3201`](#am3201).

**Fix.** Match `AM3201` where you matched `AUTOMETA_DTO_UNSUPPORTED_DECORATOR_TARGET`, for example `error.code === "AM3201"` or `warning.code === "AM3201"`. The section of [`AM3201`](#am3201) says what to do about the diagnostic.

### `AUTOMETA_DTO_DECORATOR_METADATA_MISSING` {#autometa_dto_decorator_metadata_missing}

**Status:** retired. **Severity:** error (when it was emitted). Replaced by [`AM3202`](#am3202).

**Meaning.** A standard decorator ran without `context.metadata`. The error was a `DtoDecoratorError`, a `TypeError` with this `code`.

**Emitted by.** Nothing. `@autometa/dto-builder` emitted it until it took the number `AM3202`.

**Message.**

```text
DTO default decorators need decorator metadata (context.metadata) to record "name". Use TypeScript 5.2+ or an esbuild/SWC version that supports standard decorator metadata.
```

**Triggered by.** Nothing in a current release: see [`AM3202`](#am3202).

**Fix.** Match `AM3202` where you matched `AUTOMETA_DTO_DECORATOR_METADATA_MISSING`, for example `error.code === "AM3202"` or `warning.code === "AM3202"`. The section of [`AM3202`](#am3202) says what to do about the diagnostic.
