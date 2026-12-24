# @autometa/tracing

W3C trace context for [Autometa](https://github.com/Bendat/autometa): one trace for each attempt of a scenario, a span id
for each request, in `traceparent`, with optional `baggage`. It installs with Autometa; there is nothing to add.

Turn it on in the config, per environment:

```ts
export default defineConfig({
  default: {
    tracing: { propagate: true },
  },
});
```

See the how-to "Trace a test run in your own backend" in the documentation.
