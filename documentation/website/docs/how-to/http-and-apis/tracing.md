---
title: "Trace a test run in your own backend"
sidebar_label: "Trace a run"
description: "Send W3C trace context with your suite's requests, so your services' spans can be found from each scenario."
slug: /how-to/http-and-apis/tracing
---

# Trace a test run in your own backend

Make each scenario's requests one trace in the tracing backend your services already report to, and open that trace from the report.

## Before you start

- Your suite calls your services through an [`httpClient`](../../reference/api/http-client.md#the-httpclient-fixture).
- Your services read the W3C `traceparent` header and send their spans to a tracing backend. OpenTelemetry does both by default.

To try it on your own machine, run a backend that receives OTLP, such as [Jaeger](https://www.jaegertracing.io/docs/latest/getting-started/), and point your services' exporter at it. Jaeger's all-in-one build receives OTLP over HTTP on port 4318 and shows traces on port 16686.

## 1. Turn propagation on

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    tracing: {
      propagate: true,
      link: "http://localhost:16686/trace/{traceId}",
    },
  },
});
```

`propagate` adds the header to every request. `link` is where your backend shows one trace, with `{traceId}` where the id goes; leave it out and the report shows the ids without a link.

Every request now carries `traceparent`. Each attempt of a scenario has one trace id, and each request in it has a span id of its own, so a retried scenario gives you one trace for each try. Your feature files and steps do not change.

## 2. Keep it to the environments that trace

An environment changes only the keys it names, so you can turn propagation on where a backend is there to receive it:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    tracing: { link: "https://traces.example/trace/{traceId}" },
  },
  environments: {
    staging: { tracing: { propagate: true } },
  },
});
```

```bash
pnpm exec autometa run -e staging --standalone --format messages:reports/run.ndjson
```

## 3. Leave out the services that are not yours

A client that calls someone else's API should not hand it your trace ids. Turn tracing off for that client:

```ts title="src/suite.ts"
import { defineSuite, httpClient } from "@autometa/autometa";

export const root = defineSuite({
  fixtures() {
    return {
      http: httpClient({ baseUrl: process.env.CAFE_URL ?? "http://localhost:4000" }),
      payments: httpClient({ baseUrl: process.env.PAYMENTS_URL ?? "http://localhost:4100", tracing: false }),
    };
  },
});
```

`tracing: true` on a client does the reverse: it traces that client alone, whatever the config says.

## 4. Name the run and the scenario in your services' logs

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

## 5. Choose how much is kept

Every trace asks your services to keep it. Under load that is as much tracing as your services have traffic, so lower `sample`:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    tracing: { propagate: true, sample: 0.05 },
  },
});
```

Each attempt is kept or not as a whole. The requests of one that is not still carry their ids, with the sampled flag off.

## Check it worked

Run a scenario that makes a request and writes a report:

```bash
pnpm exec autometa run --standalone --format messages:reports/run.ndjson
pnpm exec autometa-report reports/run.ndjson --out reports/report.html
```

In the report, open the scenario. **Open trace** next to its name opens the trace in your backend, and the HTTP exchange of a step lists its trace id and span ids. In the backend, your services' spans name the span id of the request as their parent. The test run sends no spans of its own, so the backend shows that parent as missing.

## Limits

- Only requests of the `@autometa/http` client carry the context. A request your steps make with `fetch` or another library does not.
- If your test process runs its own OpenTelemetry instrumentation of `fetch`, Autometa's `traceparent` replaces the one the instrumentation adds, so that the ids in your report are the ids your services saw. A `traceparent` you set on a request yourself is sent as you wrote it.
- A transport that sends through `node:http`, such as an axios transport, is not protected from an instrumentation of `node:http` that adds its own header.
- The report's trace links need the Messages stream, which the standalone runtime writes.

## Related

- [`tracing` keys](../../reference/technical/configuration.md#tracing-keys)
- [Trace context](../../reference/api/http-client.md#trace-context) on the HTTP client
