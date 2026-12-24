# @autometa/traces-fetch

Fetches the server spans of an Autometa run's traces from a tracing backend and keeps them in the run's Cucumber Messages
stream, so Autometa Report shows them under the requests that caused them.

It is an add-on to tracing, for when the backend will not be there to read after the run.

```bash
pnpm add -D @autometa/traces-fetch
pnpm exec autometa traces fetch
```

See [Keep server traces with the report](https://bendat.github.io/autometa/docs/how-to/http-and-apis/keep-server-traces).
