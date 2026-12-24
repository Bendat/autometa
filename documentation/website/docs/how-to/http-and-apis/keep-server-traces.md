---
title: "Keep server traces with the report"
sidebar_label: "Keep server traces"
description: "Fetch your services' spans after a run, and read them in Autometa Report under the requests that caused them."
slug: /how-to/http-and-apis/keep-server-traces
---

# Keep server traces with the report

An add-on to [tracing a run](./tracing.md): after the run, copy your services' spans into the run's own files, so the report shows what the server did under each request.

You need it when the traces will not be there to read later, or not by the people who read the report: the environment is torn down after the run, or CI's readers have no access to the tracing backend. When the backend outlives the run and your readers can open it, the report's **Open trace** link is enough and you can leave this out.

## Before you start

- Trace context is on (`tracing.propagate`, or `tracing.export`), as in [Trace a test run](./tracing.md).
- Your requests are recorded in the report: they go through an [`httpClient`](../../reference/api/http-client.md#the-httpclient-fixture), or a client with [`ledgerPlugin()`](../../reference/api/http-client.md#the-exchange-ledger). A request the report does not show has no trace to fetch.
- Your run writes the Messages stream, which the standalone runtime does.
- Your backend answers a request for one trace in OTLP JSON, as Jaeger does, or you [write a source](#5-read-from-another-backend) for it.

Install the add-on:

```bash
pnpm add -D @autometa/traces-fetch
```

## 1. Say where to read traces from

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    tracing: {
      export: true,
      source: { otlp: { url: "http://localhost:16686/api/v3/traces/{traceId}" } },
    },
  },
});
```

`url` is the address of one trace, with `{traceId}` where the id goes. The one above is Jaeger's. A backend that wants a credential takes it in `headers`; read it from the environment rather than writing it in the file.

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    tracing: {
      propagate: true,
      source: {
        otlp: {
          url: "https://traces.example/api/v3/traces/{traceId}",
          headers: { authorization: `Bearer ${process.env.TRACES_READ_TOKEN}` },
        },
      },
    },
  },
});
```

The resolved config is written to the project's cache folder, so give the run a token that can only read.

## 2. Fetch after the run

```bash
pnpm exec autometa run --standalone --format messages:reports/run.ndjson
pnpm exec autometa traces fetch
pnpm exec autometa-report reports/run.ndjson --out reports/report.html
```

`traces fetch` reads `reports/run.ndjson` (name others with `--messages`), asks your backend for the traces of the scenarios that failed, and writes what it gets back into the same file:

```text
Traces: 1 found.
```

A failed run ends with a failing exit code, and it is the run you most want traces for. In CI, keep the code and carry on, and fetch before you take the environment down:

```bash
status=0
pnpm exec autometa run --standalone --format messages:reports/run.ndjson || status=$?
pnpm exec autometa traces fetch
pnpm exec autometa-report reports/run.ndjson --out reports/report.html
exit $status
```

Missing traces never fail the pipeline. The command exits with `1` only when the backend refused it or every request to it failed.

## 3. Read them in the report

The line of each HTTP exchange says what the server did with it, such as `server 38 ms · 6 spans`, with the errors counted when there are any. Open the exchange to see the spans as a tree, each with its service, name, duration and a bar on one scale. A span opens to its attributes and, for a failed one, its message. In a failed step whose server had an error, the exchange is already open.

An exchange with no spans says why in one line: the backend did not have the trace in time, the trace was not sampled, the fetch failed, or the cap on traces was reached. A span that belongs to no one request is under **Other server spans** at the end of the scenario.

## 4. Choose what is fetched

```bash
pnpm exec autometa traces fetch --scope all --wait 2m --max-traces 50
```

| Option | What it changes |
|---|---|
| `--scope all` | Every scenario, not only the failed ones. A flaky scenario's failed attempts are fetched either way |
| `--wait` | How long to wait for your backend to have the traces, in all. Default `60s` |
| `--max-traces` | The most traces. Default `20`: failed attempts first, then the slowest |
| `--max-spans` | The most spans of one trace. Default `200`: failed spans and their parents first |

Spans reach a backend a while after the request, so the command asks again until they stop arriving or the wait ends. Running it again fetches only what is not there yet.

### What is kept

Only what is useful to a reader and safe to store. Of a span: its service, name, timing, status, message and these attributes, when it has them: `http.request.method`, `http.response.status_code`, `http.route`, `server.address`, `error.type`, `exception.type`, the `db.*` system, operation, collection and namespace names, the `rpc.*` system, service and method, the `messaging.*` system, destination and operation, and the older `http.method` and `http.status_code`.

Everything else is dropped, including URLs, query text, headers, bodies and stack traces. Add names of your own with `tracing.attributes`:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    tracing: {
      propagate: true,
      source: { otlp: { url: "http://localhost:16686/api/v3/traces/{traceId}" } },
      attributes: ["app.tenant.tier"],
    },
  },
});
```

What is kept is masked as the rest of the report is: values your env declares [secret](../../guide/suite-tree.md#secrets), [`reporting.redact`](../../reference/technical/configuration.md#reportingredact) and [`reporting.mask`](../../reference/technical/configuration.md#reportingmask), tokens and keys recognised by their shape, and credentials in URLs. The fetch loads your project to learn them, so run it from the project, with the same environment as the run.

Log lines are free text, so they are kept only when you ask (`--logs`, or `tracing.logs`), warnings and errors only. The built-in source has none: they come from a source of your own.

## 5. Read from another backend

When your backend has its own query API, write a module whose default export builds a source, and name it in the config:

```ts title="traces/backend.ts"
import { TraceSourceError, type TraceSource } from "@autometa/traces-fetch";

interface Options {
  api: string;
}

interface Stored {
  id: string;
  parent?: string;
  operation: string;
  service: string;
  startMillis: number;
  millis: number;
  failed: boolean;
}

export default ({ api }: Options): TraceSource => ({
  name: "our-backend",
  async fetch(traceId, { signal }) {
    const response = await fetch(`${api}/traces/${traceId}`, { signal });
    if (response.status === 404) {
      return undefined; // Not there yet: the command asks again.
    }
    if (!response.ok) {
      // `fatal` ends the whole fetch: no other trace would do better.
      throw new TraceSourceError(`the backend answered ${response.status}`, { fatal: response.status === 401 });
    }
    const stored = (await response.json()) as Stored[];
    return {
      spans: stored.map((span) => ({
        spanId: span.id,
        ...(span.parent ? { parentSpanId: span.parent } : {}),
        name: span.operation,
        service: span.service,
        startMs: span.startMillis,
        durationMs: span.millis,
        status: span.failed ? "error" : "ok",
        attributes: {},
      })),
    };
  },
});
```

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    tracing: {
      propagate: true,
      source: { use: "./traces/backend.ts", options: { api: "https://traces.example/api" } },
    },
  },
});
```

Span ids are 16 hex digits. `use` takes a package or a file of the project. Node loads it as it is, so a TypeScript file can
use only syntax Node can strip (no `enum`, no parameter properties), and in a project with `"type": "commonjs"` it is
named `.mts`. Give every attribute you have: the command keeps the allowed ones.

## Limits

- Only requests the report records have spans, and only the standalone runtime writes the stream the fetch reads.
- The built-in source asks for a trace by its id and reads OTLP JSON. A backend that works otherwise needs a source of its own.
- A trace that was not sampled is never asked for. See [`sample`](./tracing.md#6-choose-how-much-is-kept).
- Spans that reach your backend after the wait ends are missed; run the command again while the backend still has them.

## Related

- [`autometa traces fetch`](../../reference/technical/cli.md#autometa-traces-fetch)
- [`tracing` keys](../../reference/technical/configuration.md#tracing-keys)
- [Trace a test run](./tracing.md)
