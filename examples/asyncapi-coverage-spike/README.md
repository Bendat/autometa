# AsyncAPI coverage spike (throwaway)

**Not product code.** A prototype for the AsyncAPI coverage design in the design notebook
(`02-designs/asyncapi-coverage.md`). No package changed. Tests are the evidence:

```bash
corepack pnpm@10.22.0 exec vitest run          # 30 tests
SCALE=1 corepack pnpm@10.22.0 exec vitest run --silent=false test/scale.test.ts
EVIDENCE=1 corepack pnpm@10.22.0 exec vitest run test/compute.test.ts   # rewrites evidence/
```

What it proves:

- `src/model.ts` reads AsyncAPI **2.6 and 3.0** into one model whose direction is always the application's own
  (`send` / `receive`). 2.x `publish` / `subscribe` are turned around there, once.
- `src/match.ts` matches a message the suite **sent** or **received** to a channel (address templates, protocol,
  Kafka and AMQP bindings, tagged channels for addressless ones), an operation in the declared direction (the
  `application` perspective flips it; `client` does not), and a message (tag, only one, header schema, payload
  schema), and checks the payload with Ajv. Findings: undeclared channel, undeclared direction, undeclared or
  unidentified message, ties. Issues are a JSON pointer and a keyword, never a value.
- `src/record.ts` records through the executor's attach API in shared state (as the HTTP ledger does): a send on the
  step that sent it; a delivery, which arrives on a library callback outside any step, on **the step that takes it**
  from an inbox. Unread deliveries are counted, never coverage. A reply is credited to its request by the
  correlation id the same scenario sent.
- `src/compute.ts` turns records into a coverage document with `kind: "asyncapi"`: channels used, operations
  exercised, messages seen, payload checks, findings with scenarios and steps; records of another spec hash skipped.
- `test/record.test.ts` also unwraps a real `pubsubPush` delivery from `@autometa/http/envelopes` and matches it
  through a subscription → topic map.
- `test/scale.test.ts`: 10,000 matches against a 1,000-channel document.

`evidence/cafe-orders.asyncapi-coverage.json` is the document the compute test writes for three made-up scenarios.
The fixtures are a made-up cafe (`fixtures/`).
