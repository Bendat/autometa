---
title: "API coverage from an OpenAPI spec"
sidebar_label: "Measure API coverage"
description: "Measure which operations of an OpenAPI spec your suite exercises."
slug: /how-to/http-and-apis/openapi-coverage
---

# API coverage from an OpenAPI spec

Which operations of your API did the suite call, and which statuses did it see? Autometa answers from the run itself: attach the spec to your HTTP client, run the suite, then run `autometa coverage openapi` on the run's `run.ndjson`. Nothing is read from your step code, and nothing needs the service to be instrumented.

[See a sample report](../../reference/technical/sample-reports.md) with its Coverage tab.

```text
 spec ──► http client ──► ledger record per call ──► run.ndjson ──► autometa coverage openapi ──► coverage.json + Markdown
        (spec attached)   (operationId, no path)    (messages)
```

This page covers the first slice: **operations and statuses**. What is and is not counted yet is at the [end of the page](#what-is-counted-and-what-is-not-yet).

## 1. Attach the spec to the client

Name the spec in the config, and give the client its name. The [ledger](../../reference/api/http-client.md#the-exchange-ledger) is part of the `httpClient` fixture, so nothing else is needed:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    openapi: { specs: { cafe: { source: "specs/cafe.yaml" } } },
  },
});
```

```ts title="src/suite.ts"
import { defineEnv, defineSuite, e, httpClient, slot } from "@autometa/autometa";

export const root = defineSuite({
  env: defineEnv({ CAFE_URL: e.url() }),
  state: { placed: slot<{ id: number }>() },
  fixtures() {
    return { http: httpClient(({ env }) => ({ baseUrl: `${env.CAFE_URL}/v1`, spec: "cafe" })) };
  },
});
export const { When } = root;

When("I place an order for {string}", async (item: string, { state, http }) => {
  state.placed = (await http.route("orders").data({ item }).returns<{ id: number }>().post()).data;
});
```

Every call from `http`, and from any client derived from it (`http.route(...)`, `http.header(...)`), now carries the spec's name and hash, and the operation it matched. The record never holds the path you requested, a header value, or a body value, only the spec's own template. The client loads the spec the config names, once, with its first call, and that is the file the coverage command measures in step 3, so the two cannot disagree about which spec it is. The rules for matching a call to an operation (concrete paths first, the `servers` path prefix, ties) are in [Attaching an OpenAPI spec](../../reference/api/http-client.md#the-exchange-ledger) and [Matching a call](../../reference/api/openapi.md#matching-a-call).

A client that is not built by `httpClient`, or a script, passes the spec itself: `HTTP.create({ plugins: [ledgerPlugin()], spec: await loadSpec("specs/cafe.yaml", { name: "cafe" }) })`. A project that builds the spec with `createSpec` instead (from a document it reads with `readFileSync`, say) needs no hash of its own: `createSpec` computes it with [`computeSpecHash`](../../reference/api/openapi.md#computespechashdocument) when it is not given one, and the value is the one the command computes for the same file. See [`createSpec`](../../reference/api/openapi.md#createspecinput).

A different client can use a different spec by name too: `http.withSpec("loyalty")`. A call made in a `Given` step counts too: coverage is about what the suite exercised, setup included.

## 2. Run the suite and keep the stream

```bash
pnpm exec autometa run --format messages:reports/run.ndjson
```

Each call is an attachment on the step that made it. Nothing else is needed: the coverage command reads the same file any other report reads.

## 3. Run the coverage command

The specs are the ones the config names in `openapi.specs` (step 1), as for [`generate openapi`](../../reference/technical/cli.md#autometa-generate-openapi):

```bash
pnpm exec autometa coverage openapi --messages reports/run.ndjson
```

```text
cafe: operations 3/4 (75%), statuses 5/7 (71.4%), 2 findings
  reports/cafe.coverage.json
  reports/cafe.coverage.md
```

| Option | Meaning |
| --- | --- |
| `--messages <files...>` | One or more run streams. Their calls are merged (see [Shards and several runs](#shards-and-several-runs)). Required. |
| `--spec <names...>` | Only these specs, by their name in `openapi.specs`. Default: every configured spec. |
| `--out <dir>` | Where `<spec>.coverage.json` and `<spec>.coverage.md` go, relative to the folder you run from. Default `reports`. |
| `--threshold <measure=percent...>` | A gate: `operations=80 statuses=50`. Exit code `8` when a measure is below its percent. |
| `--fail-on <finding...>` | A gate: `undocumented-operation`, `undeclared-status` or `ambiguous-match`. Exit code `8` when there is one. |
| `-c`, `-e` | The config file and the profile, as for `run`. |

The full option list, exit codes and errors are in the [CLI reference](../../reference/technical/cli.md#autometa-coverage-openapi).

**Why a command, not a reporter inside `run`.** The calls are already in the stream, so the command works on any stored run, on the merge of several shards' streams, and on a run from another machine, without running the tests again. A reporter hook inside `run` would only see one process's run and would need a place in the run pipeline that does not exist yet. A `run`-time hook can call the same function later.

## 4. Read the Markdown

This is a file written by the command above for a run of seven scenarios against a small cafe service (one operation is never called, one call is not in the spec, and one status is not declared):

```md
## API coverage: cafe

`specs/cafe.yaml` · OpenAPI 3.0.3 · `sha256:bfc1f33d…` · 8 exchanges in 7 scenarios

| Measure | Covered | Total | % |
| --- | ---: | ---: | ---: |
| Operations | 3 | 4 | 75% |
| Statuses | 5 | 7 | 71.4% |

| Operation | Endpoint | Statuses | Scenarios |
| --- | --- | --- | ---: |
| `listOrders` | `GET /orders` | `200+` | 1 |
| `createOrder` | `POST /orders` | `201+` `400+` `503!` | 4 |
| `getOrder` | `GET /orders/{orderId}` | `200+` `404+` | 2 |
| `cancelOrder` | `DELETE /orders/{orderId}` | not hit | 0 |

`+` seen, `-` declared and not seen, `!` seen and not declared. `4XX` is one status, covered by any 4xx. `default` is not counted.

### Findings

- **undocumented** `GET` (no path is recorded), 1 exchange, from "Review the audit trail" (features/orders.feature), step "I read the audit trail"
- **undeclared status** `createOrder` returned 503, 1 exchange, from "Place an order while the kitchen is closed" (features/orders.feature)
```

Put it in a CI job summary with `cat reports/cafe.coverage.md >> "$GITHUB_STEP_SUMMARY"`. With a gate, the measures get a `Gate` column and the file ends with the verdict:

```md
| Measure | Covered | Total | % | Gate |
| --- | ---: | ---: | ---: | ---: |
| Operations | 3 | 4 | 75% | 80% FAIL |
| Statuses | 5 | 7 | 71.4% | 70% pass |

**Gate failed:** operations 75% < 80%; 1 undocumented exchange (undocumented-operation). Exit code 8.
```

## 5. Read coverage.json

`coverage.json` is complete and versioned (`"version": 1`; a reader ignores fields it does not know). It is what a tool, a dashboard or an agent reads; the Markdown is built from it. This is the shape, cut down:

```json
{
  "version": 1,
  "spec": { "name": "cafe", "source": "specs/cafe.yaml", "hash": "sha256:bfc1f33d…", "declaredVersion": "3.0.3", "title": "Cafe orders", "version": "1.0.0" },
  "inputs": { "sources": 1, "exchanges": 8, "scenarios": 7 },
  "measures": {
    "operations": { "covered": 3, "total": 4, "percent": 75 },
    "statuses": { "covered": 5, "total": 7, "percent": 71.4 }
  },
  "operations": [
    {
      "id": "cancelOrder", "method": "DELETE", "path": "/orders/{orderId}", "tags": ["orders"], "deprecated": false,
      "state": "not-hit", "exchanges": 0, "scenarios": 0,
      "statuses": [
        { "status": "204", "covered": false, "exchanges": 0, "seen": [] },
        { "status": "404", "covered": false, "exchanges": 0, "seen": [] }
      ],
      "undeclaredStatuses": []
    }
  ],
  "findings": [
    {
      "kind": "undocumented", "method": "GET", "exchanges": 1,
      "scenarios": [{ "name": "Review the audit trail", "uri": "features/orders.feature" }],
      "steps": ["I read the audit trail"]
    },
    { "kind": "undeclared-status", "operationId": "createOrder", "status": 503, "exchanges": 1, "scenarios": [{ "name": "Place an order while the kitchen is closed", "uri": "features/orders.feature" }] }
  ],
  "skipped": { "otherSpecs": [], "withoutSpec": 0 }
}
```

`gate` is added when a threshold or `--fail-on` was given. `tagGroups` (`[{ "name": "Sales", "tags": ["orders", "billing"] }]`) is added when the spec declares `x-tagGroups`, the Redoc extension that sorts tags under headings; the report uses it to group a large spec the way its author does. The same computation is available from code: `computeCoverage(spec, observations)` and `renderCoverageMarkdown(report)` in `@autometa/openapi`, and `runCoverageOpenapi` in `@autometa/openapi/runner` (what the command calls).

## See it in Autometa Report

`coverage.json` is the document the [Autometa Report](../../reference/technical/report.md) reads. Pass it to `autometa-report` and the report gains a Coverage tab with the measures, the operations and their statuses, the findings, and a link from a finding to the scenario that made the call:

```bash
pnpm exec autometa-report reports/run.ndjson --coverage reports/cafe.coverage.json
```

The report reads the document and counts nothing itself. See [The Coverage tab](../../reference/technical/report.md#the-coverage-tab).

## How it is counted

**Conditions.** One per operation, and one per *declared status* of each operation:

- `200` and `404` are two conditions; a class such as `4XX` is **one** condition, covered by any status from 400 to 499.
- A status that has its own condition and falls in a declared class counts for both: a `400` covers a declared `400` and a declared `4XX`.
- `default` is **not a target**: it declares no condition. An operation that declares only `default` is full as soon as it is called, and every status is declared for it.
- A call that ended without a response (a refused connection, a timeout) covers the operation, and no status.

**Operation states.** `full`: called, and every declared status seen. `partial`: called, some declared status not seen. `not-hit`: never called.

**Measures.** *Operations* is the operations called over the operations in the spec. *Statuses* is the declared status conditions seen over the declared status conditions. They are reported on their own lines: there is no blended score. *Exercised*, not verified: a call counts whether or not a step checked the answer.

**Findings.**

| Finding | Meaning |
| --- | --- |
| `undocumented` | The client had the spec, and the spec has no operation for the call. A record holds no path, so the finding names the method, the template when a plugin set one, and the steps and scenarios that made the calls. |
| `undeclared-status` | The operation was called and answered with a status it does not declare (and it has no `default`). |
| `ambiguous` | The call matched more than one template and the tie-break chose. Fix the spec: two templates overlap. |

**Without a spec.** An exchange made by a client with no spec attached (none given, or `.withSpec(null)`) is not matched to any operation and is not counted in either measure. The command counts it in `skipped.withoutSpec`, and the Markdown says "N exchanges from clients with no spec are not counted." The Coverage tab of the report shows the same count. A call outside the API under test is therefore never a finding, and never lowers the figures: [Calls outside your API](./calls-outside-your-api.md) shows how to make one.

### Shards and several runs

Pass every stream: `--messages shards/a/run.ndjson shards/b/run.ndjson` (the shell expands `shards/*/run.ndjson`; on Windows, list the files). The calls are one list, so workers, shards, retries and several runs merge, and a condition is covered once however many calls reached it. A scenario is counted once by its feature file and name.

Records are merged by **spec hash**: only calls recorded against exactly this version of the spec count. Calls recorded against another version (the spec changed since the run), and calls from clients with no spec, are listed under `skipped` in `coverage.json` and under "Not counted" in the Markdown, never mixed in.

### A `query` operation

An OpenAPI 3.2 `query` operation is counted like any other, under the method `QUERY`. A call made with `.query()` or `When I QUERY /orders/search` is recorded as `QUERY`, matched to the operation by method and path, and shows in the table beside the others:

| Operation | Endpoint | Statuses | Scenarios |
| --- | --- | --- | ---: |
| `searchOrders` | `QUERY /orders/search` | `200+` `400-` | 1 |

A `GET /orders/search` is a different operation from `QUERY /orders/search`: if the spec documents only the second, a `GET` is an `undocumented` finding. Specs older than 3.2 have no `query` operations, so nothing changes for them.

## What is counted, and what is not yet

| Counted now | Not yet |
| --- | --- |
| Operations called, in `full`, `partial` and `not-hit` | Parameters, enum values, request and response body fields |
| Declared statuses seen (`4XX` once, `default` not a target) | Verified calls (a step checked the answer) next to exercised |
| Findings: undocumented, ambiguous, undeclared status | Response conformance against the spec (`warn` and `fail`) |
| Merging streams, by spec hash | Merging two `coverage.json` files, `--allow-spec-drift` |
| `--threshold` and `--fail-on` on the command line, exit code 8 | `thresholds` and `failOn` in the config, by tag, `exclude` |
| `coverage.json` and Markdown | HTML, SARIF, JUnit, diff against a baseline or a changed spec |
| A match by method and path | `tagged` matches (`.operation(id)`), deprecated operations in use, derived `operationId`s as a note |
