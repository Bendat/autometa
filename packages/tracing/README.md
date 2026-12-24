# @autometa/tracing

Tracing for [Autometa](https://github.com/Bendat/autometa). It installs with Autometa; there is nothing to add.

- **Trace context.** One trace for each attempt of a scenario and a span id for each request, in a W3C `traceparent`,
  with optional `baggage`.
- **Export.** The run's own spans (scenarios, steps, hooks and requests), sent to your tracing backend over OTLP/HTTP
  as the run goes on, so your services' spans nest under the step that called them.

Turn them on in the config, per environment:

```ts
export default defineConfig({
  default: {
    tracing: { export: true },
  },
});
```

`export` turns trace context on with it; `tracing: { propagate: true }` sends the context alone.

See the how-to "Trace a test run in your own backend" in the documentation.
