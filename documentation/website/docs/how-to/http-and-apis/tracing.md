---
title: "Trace a test run in your own backend"
sidebar_label: "Trace a run"
description: "Send your run's spans and W3C trace context to your tracing backend, so your services' spans nest under the step that called them."
slug: /how-to/http-and-apis/tracing
---

# Trace a test run in your own backend

See a scenario in the tracing backend your services already report to: its steps, the requests each step made, and what your services did with each one.

Two settings do it, and you can use either alone:

| Setting | What your backend gets |
|---|---|
| `propagate` | Your services' spans, one trace for each attempt of a scenario, because each request carries a W3C `traceparent` header |
| `export` | The run's own spans too (scenario, steps, hooks and requests), with your services' spans nested under them |

## Before you start

- Your suite calls your services through an [`httpClient`](../../reference/api/http-client.md#the-httpclient-fixture).
- Your services read the W3C `traceparent` header and send their spans to a tracing backend. OpenTelemetry does both by default.
- For `export`, your backend receives OTLP over HTTP, as OpenTelemetry collectors and most backends do.

To try it on your own machine, run [Jaeger](https://www.jaegertracing.io/docs/latest/getting-started/), which takes traces and shows them in one container:

```bash
docker run --rm --name jaeger -p 16686:16686 -p 4318:4318 jaegertracing/jaeger:2.23.0
```

It receives OTLP over HTTP on port 4318, so point your services' exporter there; `export: true` below then needs no address. Open `http://localhost:16686` to see the traces.

## 1. Send the run's spans and trace context

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    tracing: {
      export: true,
      link: "http://localhost:16686/trace/{traceId}",
    },
  },
});
```

`export: true` sends the run's spans as the run goes on, and turns `propagate` on with it. `link` is where your backend shows one trace, with `{traceId}` where the id goes; leave it out and the report shows the ids without a link. Your feature files and steps do not change.

Each attempt of a scenario is one trace, so a retried scenario gives you one trace for each try:

```text
Refund an order                      scenario
├── Given a paid order               step
│   └── POST /orders                 request
│       └── (your services' spans)
└── When the barista refunds it      step
    └── POST /orders/{id}/refunds    request
        └── (your services' spans)
```

To send `traceparent` and nothing of the run itself, set `propagate: true` instead of `export`. Your backend then holds your services' spans in one trace for each attempt, under a parent it never receives.

## 2. Say where the spans go

`export: true` reads the variables OpenTelemetry's SDKs read, so a pipeline that already sets them needs nothing more:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=https://collector.example:4318 OTEL_SERVICE_NAME=cafe-suite pnpm exec autometa run
```

| Variable | What it sets |
|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | The collector. Spans are posted to `/v1/traces` under it. Default: `http://localhost:4318` |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | The full URL for spans, instead of the one above |
| `OTEL_EXPORTER_OTLP_HEADERS` | Headers for each export, as `name=value,name2=value2`, percent-encoded. A collector's credential goes here |
| `OTEL_EXPORTER_OTLP_TRACES_HEADERS` | The same, for spans alone: added to the ones above, and taken before them |
| `OTEL_SERVICE_NAME` | The service your spans are filed under. Default: `autometa` |

Spans are sent as OTLP over HTTP, as JSON. An endpoint set up for gRPC, usually port 4317, does not receive them: give the HTTP one, usually port 4318.

The config can say the address itself, which is taken before the variables:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    tracing: { export: { endpoint: "http://collector.internal:4318/v1/traces", headers: { "x-team": "orders" } } },
  },
});
```

Keep credentials in the variable: the resolved config is written to the project's cache folder. A header in the config whose name reads as a credential's gets a warning, [`AM4602`](../../reference/technical/error-codes.md#am4602).

## 3. Keep it to the environments that trace

An environment changes only the keys it names, so you can turn tracing on where a backend is there to receive it:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    tracing: { link: "https://traces.example/trace/{traceId}" },
  },
  environments: {
    staging: { tracing: { export: true } },
  },
});
```

```bash
pnpm exec autometa run -e staging
```

## 4. Leave out the services that are not yours

A client that calls someone else's API should not hand it your trace ids. Turn tracing off for that client:

```ts title="src/suite.ts"
import { defineEnv, defineSuite, e, httpClient } from "@autometa/autometa";

export const root = defineSuite({
  env: defineEnv({
    CAFE_URL: e.url().default("http://localhost:4000"),
    PAYMENTS_URL: e.url().default("http://localhost:4100"),
  }),
  fixtures() {
    return {
      http: httpClient(({ env }) => ({ baseUrl: env.CAFE_URL })),
      payments: httpClient(({ env }) => ({ baseUrl: env.PAYMENTS_URL, tracing: false })),
    };
  },
});
```

Its requests carry no header and have no span. `tracing: true` on a client does the reverse: it sends the header from that client alone, whatever the config says.

## 5. Name the run and the scenario in your services' logs

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    tracing: { propagate: true, baggage: true },
  },
});
```

With `baggage`, each request also carries a W3C `baggage` header with `autometa.run` (the run's id) and `autometa.scenario` (the feature file and the scenario's name, percent-encoded). A service that copies baggage onto its spans or logs can then be searched by either. Scenario names leave your test process this way, so it is off unless you ask.

## 6. Choose how much is kept

Every trace asks your services to keep it. Under load that is as much tracing as your services have traffic, so lower `sample`:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    tracing: { export: true, sample: 0.05 },
  },
});
```

Each attempt is kept or not as a whole. One that is not exports no spans, and its requests still carry their ids, with the sampled flag off.

## Check it worked

Run a scenario that makes a request and writes a report:

```bash
pnpm exec autometa run --standalone --format messages:reports/run.ndjson
pnpm exec autometa-report reports/run.ndjson --out reports/report.html
```

In the report, open the scenario. **Open trace** next to its name opens the trace in your backend, and the HTTP exchange of a step lists its trace id and span ids. In the backend, the trace starts with a span named after the scenario, and your services' spans sit under the request that caused them.

With `propagate` alone, your services' spans name the span id of the request as their parent, and the backend shows that parent as missing.

## What is sent

| Span | Its name | What it says |
|---|---|---|
| Scenario | The scenario's name | Feature, feature file, tags, environment, attempt, status, run id |
| Step or hook | The step's keyword and text, or the hook's name | Status, and for a failure the error's class and message |
| Request | The method and the route template, such as `GET /orders/{id}` | Method, status, template and server name, and for a failure the error's class. One span for each retry |

A failed step, hook or request has the status `ERROR`. A request is failed when it threw or the answer was 400 or higher, as OpenTelemetry's own client spans are.

One hook is Autometa's own: the after-scenario hook that runs a suite's [cleanups](../../reference/api/suite-tree-api.md#the-world). It has a span only when a request was sent from it, or it failed, so a trace shows what your suite did.

A request span carries no header, body, query or concrete path, and no error message, which could quote one. Names and messages are masked as the run's report is: declared secrets, the values [`reporting.redact`](../../reference/technical/configuration.md#reportingredact) names, bearer tokens and keys recognised by their shape, credentials in URLs, and signed-URL and [`reporting.mask`](../../reference/technical/configuration.md#reportingmask) query parameters. A name is cut at 200 characters and a message at 500.

Spans are sent in batches while the run goes on, and each feature waits a few seconds at most for its own when it ends. A backend that is down or refuses them never fails a run: you get one warning, [`AM4601`](../../reference/technical/error-codes.md#am4601), with the address and how many spans were lost.

## Limits

- Only requests of the `@autometa/http` client carry the context and have spans. A request your steps make with `fetch` or another library does not.
- A request outside a scenario, such as one in a feature hook, is a trace of its own.
- A skipped step or scenario has no span, and neither has a hook outside a scenario, such as `BeforeFeature`.
- If your test process runs its own OpenTelemetry instrumentation of `fetch`, Autometa's `traceparent` replaces the one the instrumentation adds, so that the ids in your report are the ids your services saw. A `traceparent` you set on a request yourself is sent as you wrote it, and the request has no span of Autometa's.
- A transport that sends through `node:http`, such as an axios transport, is not protected from an instrumentation of `node:http` that adds its own header.
- The report's trace links need the Messages stream, which the standalone runtime writes. `export` works on every runtime: standalone, Vitest, Jest and Playwright.

## Related

- [Keep server traces with the report](./keep-server-traces.md), when the backend will not be there to read later
- [`tracing` keys](../../reference/technical/configuration.md#tracing-keys)
- [Trace context](../../reference/api/http-client.md#trace-context) on the HTTP client
