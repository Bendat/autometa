# Suite tree example: a cafe

A project written as a suite tree, run by the standalone runtime, Vitest, Jest and Playwright. It is the
`vitest-modules-scoping` example (a root, one group with two modules, hoisted features, hooks) without a builder: each
node of the tree declares its own steps and hooks, and a step's handler receives a world that has `ensure`, `is` and
the rest.

It needs no API or network access: the cafe's API and the loyalty service are two stand-in servers (`src/stub.ts`) that a worker starts on loopback ports.

One group, `web`, runs on Playwright only and reads Playwright's own `page` and `request`. Its page scenario needs
Chromium: `pnpm --filter @autometa/examples-suite-tree-cafe exec playwright install chromium`.

## The tree

```
src/
  suite.ts                    root: parameter type {drink}, matcher toBeOnTheMenu, a Before hook, root steps,
                              fixtures: the stub services and `db` (worker), then `http`, an `httpClient` package fixture (layers),
                              env: CAFE_NAME, CAFE_URL, and two keys the root leaves optional
  ../.env                     the values the committed project runs with (demo values only; `.env.local` is git-ignored)
  packs/stamp-card.ts         a step pack: steps that need `http`, and a slot of its own
  packs/delivery-steps.ts     mapped steps that send and read Pub/Sub messages, with an envelope
  till.ts                     a stand-in for the till the orders module prices with
  printer.ts                  a package-style fixture that brings a matcher and a facet (`packageFixture` with `assertions`)
  stub.ts, db.ts              the stand-in services (a cafe API and a loyalty service) and the database the fixtures build
  journal.ts                  what the scenario did so far, for the ordering examples; and what the rule hooks did
  features/
    root.feature              features of the root
    hoisted-tag.feature       @scope(api:example): a feature outside the module's folder
  groups/api/
    node.ts                   the group "api"
    api.steps.ts              its steps and its Before hook
    api.feature
    example/{node.ts, example.steps.ts, ordering.feature, rules.feature}     module api/example: rule hooks too
    other/{node.ts, other.steps.ts, ordering.feature}         module api/other
    timing/{node.ts, timing.steps.ts, timing.feature, menu.ts}   module api/timing: `scenario.startedAt`, and a facet
    orders/{node.ts, orders.steps.ts, receipt.ts, orders.feature}   module api/orders: state slots
    orders/{data.steps.ts, note.ts}                          the same module's steps that declare a table and a doc string
    orders/refunds/{node.ts, refunds.steps.ts, refunds.feature}     submodule api/orders/refunds: three levels down
    bills/{node.ts, bills.steps.ts, stamp-line.ts, bills.feature}   module api/bills: an override of `http` to a route, in layers, and the stampCard pack
    tabs/{node.ts, tabs.steps.ts, tabs.feature, receipts.feature}   module api/tabs: the worker's `db`, a scenario fixture, a package fixture that brings assertions
  groups/events/
    node.ts, deliveries.feature                              group "events": messages the cafe consumes and publishes, all mapped
  groups/loyalty/
    node.ts, loyalty.steps.ts, loyalty.feature                group "loyalty": requires CAFE_LOYALTY_KEY, a secret
    gold/{node.ts, gold.steps.ts, gold.feature}               module loyalty/gold: requires CAFE_GOLD_CARD, which nothing sets: pending
  groups/web/
    node.ts, web.steps.ts, web.feature                        group "web": Playwright only; a price asked with `request`, no browser
    board/{node.ts, board.steps.ts, board.feature}            module web/board: declares `playwright: ["page"]`
```

`autometa.config.ts` lists the node files as step files, and `modules.discover` reads the groups and modules from the
folders of `src/groups` (the examples `vitest-modules-scoping` and `modules-examples` write theirs out under
`modules.groups`):

```ts
roots: {
  features: ["src/features", "src/groups"],
  steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
},
modules: {
  stepScoping: "scoped",
  hoistedFeatures: { scope: "tag", strict: true },
  discover: "src/groups",
},
```

A feature is placed by its folder (`src/groups/api/example/` is the module `api/example`) or by a `@scope(...)` tag.
A feature at a node sees that node's steps, its group's and the root's. Both modules define
`the api module step is visible`; each module's features reach only their own.

## What it shows

| Behaviour | Where |
| --- | --- |
| A hook on the root runs before the hook of a group | `suite.ts`, `groups/api/api.steps.ts`, `the api setup ran after the root setup` |
| A step's parameters come first, then the world | `Then("{drink} is on the menu", (name, { ensure }) => ...)` |
| A parameter type declared on the root is used in a group | `the api group serves a {drink}` |
| A matcher declared on the root, as `ensure(x).toBeOnTheMenu()` and as `is.toBeOnTheMenu()` inside `toEqual` | `groups/api/api.steps.ts` |
| The world's `ensure` is the whole assertion library (`.not`, `toBeGreaterThan`, ...), with the node's matchers added | `groups/loyalty/loyalty.steps.ts` |
| `scenario.startedAt`: a `Before` hook and a later step read one moment; a feature-scoped fixture collects each scenario's, and `AfterFeature` checks no two are alike | `groups/api/timing/timing.steps.ts` |
| A facet whose context names the root's matcher, used on every item of a list, negated too | `groups/api/timing/menu.ts` |
| Two modules, one step text, no clash | `example.steps.ts`, `other.steps.ts` |
| A module's `state`: `response<PlacedOrder>("Place Order")` and `slot<number>()`, written and read with property syntax by steps of one scenario | `groups/api/orders/node.ts`, `orders.steps.ts` |
| A group's slot, given a default by a `Before` hook and seen by the modules below | `groups/api/node.ts`, `api.steps.ts` |
| `state.has(name)` for a value that may be absent, and state that starts empty in every scenario | `nothing has been ordered yet` |
| A helper that is not handed the world, through the node's `state` handles (`state.placed.get()`) | `groups/api/orders/receipt.ts` |
| Reading a slot nobody set is AM2507, and a step can catch it | `the customer asks for the order before ordering` |
| `httpClient` (from `@autometa/autometa`, the same function as `@autometa/http/runner`'s): a package fixture at the top of the world (`({ http }) => ...`), one per scenario, with base URL and an `api-key` header from `env` | `suite.ts`, `I ask the cafe for the price of a {drink}` |
| The ledger: every call through `http` and the clients derived from it is recorded in order, per scenario; the record holds header names, never values | `the ledger lists the cafe call and then the loyalty call`, `groups/api/api.steps.ts` |
| A second service as a named fixture derived from `http` with `with({ baseUrl, headers })` and `withoutHeader(...)`: it shares the ledger and the masking | `loyaltyApi` in `groups/api/node.ts` |
| A mapped pack anchored on a group, whose `http` reads the client a class holds, with an action that has no `storeAs` | `packs/card-desk-steps.ts`, `groups/api/mapped/mapped.feature` |
| An event consumer: a mapped step says `message`, and the pack's `pubsubPush` envelope sends it as a push delivery; a check reads inside a pulled message with `message: { at }` | `packs/delivery-steps.ts`, `groups/events/deliveries.feature` |
| A secret header masked in the `capture` attachment of every call (header, URL and body), and absent from the Messages stream | `suite.ts` (`capture: true`); the masks are checked in the Messages stream by `packages/http/integration/http-client-fixture.integration.test.ts` |
| A module's call goes to the root's base URL; a group overrides `http` to another service (`groups/loyalty/node.ts`) and a module to a route (`bills`) | `the orders module calls the cafe at the root's base URL` |
| A worker fixture shared by two scenarios of one worker, closed when the worker ends | `db` in `suite.ts`, `groups/api/tabs` |
| A helper awaits an asynchronous fixture with `api.current().ready("stub")`, for a step whose text does not name it; the plain read fails with AM2517 when the feature runs alone | `groups/api/stub-address.ts`, `groups/api/helper-fixture.feature` |
| A scenario fixture with a teardown that runs after the scenario | `tab` in `groups/api/tabs/node.ts` |
| A package fixture that brings a matcher and a facet: the module declares the fixture and no `assertions`, and its steps use `ensure(...).toFitTheTape()` and `ensure.tape.shows(...)`, negated too | `printer.ts`, `groups/api/tabs/receipts.feature` |
| An override of `http` for one module (the module next door keeps the root's), and a client built from the overridden one with `layers` | `groups/api/bills/node.ts` |
| A typed `env` from `defineEnv`, with a default (`CAFE_NAME`) and a value from `.env`; a fixture reads it too (`http` is built from `CAFE_URL`) | `suite.ts`, `.env`, `the cafe is called {string}` |
| A key the root leaves optional, made required in a group with `parent.KEY.required()`, so the group's `env.KEY` is a `string` | `groups/loyalty/node.ts` |
| A secret: read by name, never in `Object.keys`, a spread or JSON, and masked in a failure | `groups/loyalty/loyalty.steps.ts` |
| `requires`: a scenario whose node needs a key the profile does not set is left pending, with the reason, instead of failing | `groups/loyalty/gold/node.ts` (set `CAFE_GOLD_CARD=gold-0001` to run it) |
| `autometa env check`: says before a run which nodes the profile can run (`partial`, exit `7`: `loyalty/gold` would be pending), without starting the stub services; `-g loyalty` narrows it | `pnpm exec autometa env check` |
| A step pack: `defineStepPack` with `need<{ http: Http }>()` and a slot of its own, attached with `use: [stampCard]`; its steps run with the module's overridden `http` | `packs/stamp-card.ts`, `groups/api/bills/node.ts`, `a new stamp card` |
| A pack's slot read by a step that is not the pack's, through the pack's handle, and absent from the world | `groups/api/bills/stamp-line.ts`, `the world does not hold the card` |
| A `#groups/<group>[/<module>]` import of a node, from one `imports` entry in `package.json` | `"#groups/*": "./src/groups/*/node.ts"` |
| A submodule of a module, declared in the config's `submodules` and made with `module.module(name)`: its path is `api/orders/refunds`; it sees the steps, fixtures and hooks of every node above it, and its own step of a text its module also defines wins | `groups/api/orders/refunds/` |
| Playwright's `request` on the world, without a browser and without a declaration | `groups/web/web.steps.ts` |
| Playwright's `page` (and with it `context`) on the world, asked for by the node with `playwright: ["page"]`, read by an arrow step, a `function` step (`this.page`) and an `After` hook; its types come from `import "@autometa/playwright-loader/world"` in `suite.ts` | `groups/web/board/`, `suite.ts` |
| Before hooks on the group, the module and the submodule run root first, and After hooks run deepest first, checked by an After hook that throws when the order is wrong | `refunds.steps.ts`, `orders.steps.ts`, `api.steps.ts` |

## A submodule three levels down

`api/orders/refunds` is a submodule of the `orders` module. The config declares it under `orders`:

```ts title="autometa.config.ts"
api: { root: "src/groups/api", modules: ["example", "other", { name: "orders", submodules: ["refunds"] }, "bills", "tabs"] },
```

and its node is made from the module, so its path is `api/orders/refunds`:

```ts title="src/groups/api/orders/refunds/node.ts"
import { orders } from "../node";

export const refunds = orders.module("refunds", {});
export const { Given, Then, Before, After } = refunds;
```

The feature in that folder sees the steps of `orders`, of `api` and of the root. Where `orders` and `refunds` define the
same step, the submodule's runs:

```ts title="src/groups/api/orders/refunds/refunds.steps.ts"
Given("the refund policy is {word}", (policy: string) => {
  journal.record(`policy:refunds:${policy}`);   // orders defines the same text and records `policy:orders:...`
});
```

The hooks run root first (`root:before`, `api:before`, `orders:before`, `refunds:before`), and After hooks run deepest
first (`refunds:after`, `orders:after`, `api:after`). The `api` group's After hook throws if a refunds scenario ended in
any other order, so the scenario fails under every runner.

## Running it

```bash
pnpm --filter @autometa/examples-suite-tree-cafe run features              # all four, one after the other
pnpm --filter @autometa/examples-suite-tree-cafe run features:standalone   pnpm --filter @autometa/examples-suite-tree-cafe run features:vitest
pnpm --filter @autometa/examples-suite-tree-cafe run features:jest
pnpm --filter @autometa/examples-suite-tree-cafe run features:playwright
```

Build the packages first (`pnpm build`); the example runs against their built output. The standalone script runs
the built entry point of `@autometa/autometa` directly (`node ./node_modules/@autometa/autometa/dist/bin.cjs run --standalone`),
because pnpm links the `autometa` bin only when core was already built at install time; in your own project
`pnpm exec autometa run --standalone` does the same.

`integration/` holds the example's integration test: `pnpm --filter @autometa/examples-suite-tree-cafe run test:integration`
runs `integration/import-order.test.ts`, which starts Playwright on a small fixture in `integration/import-order/` (a slow
group and a fast group, one feature each). Two spec files import the two features in opposite orders, and the test asserts
that each spec declares and runs its features in the order it imports them.
`integration/playwright-fixtures.test.ts` runs Playwright on `integration/playwright-fixtures/`: only the node that declares
`page` launches a browser, an undeclared read fails with AM2538, and what `request` and `page` do is shown inside its
step in Playwright's report. The `page` part is skipped where no browser is installed, unless `CI` is set.
`integration/serial.test.ts` runs the built CLI on a fixture in `integration/serial/` with three workers: three feature files
run in parallel, and two that must not (`closing.feature`, named in `test.serial`, and `counting.feature`, tagged `@serial`)
run after all of them have finished, one after another in one process. Each step notes when it begins and ends in a file, and
the test reads the order from it. See [Run feature files in parallel](https://bendat.github.io/autometa/docs/how-to/running/parallel-feature-files).

## Notes

- The imports are from `@autometa/autometa`, the same on all four runners. Its ES module build loads in a plain Node ES
  module process, which is what Playwright's loader is.
- The project lists `@autometa/autometa`, the host package of each runner (`@autometa/vitest-plugins`,
  `@autometa/jest-transformer`, `@autometa/playwright-loader`) and the hosts (`vitest`, `jest`, `@playwright/test`).
  Its files import the HTTP client from the root, and the step packs, the spec reader, the env helpers and the Gherkin
  types from `@autometa/autometa/http/steps`, `/openapi`, `/env` and `/gherkin`, so `@autometa/http`,
  `@autometa/openapi`, `@autometa/env` and `@autometa/gherkin` are not listed. The executors, `@autometa/runner`,
  `@autometa/executor`, `@autometa/scopes` and `@autometa/cli` are not listed either: a host package brings the
  executor and the runner its generated module calls, and `@autometa/autometa` carries the `autometa` command.
- Playwright needs the loader registered: `node --import @autometa/playwright-loader/register
  ./node_modules/@playwright/test/cli.js test`. `autometa run` does that itself.
- Try it: `CAFE_GOLD_CARD=gold-0001 pnpm --filter @autometa/examples-suite-tree-cafe run features:standalone` runs the gold scenario instead of skipping it.
- `rules.feature` has two `Rule:` blocks and a scenario outside both. `BeforeRule` and `AfterRule` are written on the `api` group and on the `example` module: they run once for each rule, the group's `BeforeRule` first and the module's `AfterRule` first, and never for the scenario outside a rule. The module's `@late` hook runs only for the rule tagged `@late`. A rule hook has no scenario, so it writes to `ruleJournal`, and an `AfterFeature` hook checks the whole sequence.
- `journal.ts` records which hook ran first, for the ordering scenarios. What the orders scenarios share lives in slots.
- `tsconfig.json` sets `"paths": {}`. The repository's shared tsconfig maps `@autometa/*` to package sources, and
  Playwright applies `paths`, so without the override it would load every package from `src` instead of the built
  packages a project installs.

## A secret-looking process variable is masked in every worker

Each runner config (`vitest.config.ts`, `jest.config.cjs`, `playwright.config.ts`) and `autometa.config.ts` sets `CAFE_RELAY_TOKEN` (a made-up value) with `??=` in the main process, before any worker starts, so the variable works on every OS and workers inherit it. No env declares it, but its name looks like a secret, so each run registers it with the redactor when it starts, in the main process and in every runner worker, whatever `--format` is. The scenario "The relay token is kept out of the report" (`features/root.feature`) checks inside the worker that the redactor masks it, on the standalone runtime, Vitest, Jest and Playwright. Without the variable the step fails, so the scenarios need the config to load first; running a runner directly works the same as through the scripts.

## Tables and doc strings

A step that reads a table or a doc string declares it in its options (`src/groups/api/orders/data.steps.ts`):

```ts
When(
  "the customer orders these drinks:",
  { table: tableOf({ quantity: "int", drink: "drink" }) },
  ({ table, state }) => {
    // table.hashes() is { quantity: number; drink: Drink }[]: `drink` is the root's {drink} parameter type.
    state.totals = table.hashes().map(({ drink, quantity }) => till.place(drink, quantity).body.total ?? 0);
  }
);

When("the customer leaves this note:", { docString: docStringOf.json(orderNote) }, ({ docString, state }) => {
  state.note = docString.value; // parsed and checked by the schema before the step ran: an OrderNote
});
```

A table whose fields are the feature's to choose names no columns: `extraColumns` reads every one with the cell type it
gives, and `transpose: true` reads a `| field | value |` table as one record.

```ts
When("the customer describes an order field by field:", { table: tableOf({}, { extraColumns: "json" }), transpose: true }, ({ table, state }) => {
  const [order = {}] = table.hashes(); // `#null` is null, and a `#notpresent` field is not there
  state.described = order;
});
```

`tableOf` and `docStringOf` come from the node the step is declared on, so a column can name that node's parameter
types and a registered table or doc-string type is one the node or an ancestor lists in `tableTypes` or
`docStringTypes`. A step that declares nothing has no `table` and no `docString`: reading one is a compile error, and a
feature that gives the step one fails it when it starts (AM2302 for a table, AM2309 for a doc string). The step packs
(`httpSteps`, `defineHttpSteps`) declare the tables and doc strings their own steps read.
