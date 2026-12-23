# The café: the project the guide is written from

This is the finished project of the Autometa guide. The guide builds a suite for a small café API, one chapter at a time, and every
code block in it is a named region of a file here. A spec fails when a page and its file differ, so the guide cannot describe code
that no longer runs.

It is not the framework's acceptance project: that is [`suite-tree-cafe`](../suite-tree-cafe), whose features test Autometa itself.
Here every feature states behaviour a café owner would recognise, and the code is the code a reader would write.

## Run it

From the repository root, after `pnpm install` and `pnpm build`:

```bash
pnpm --filter @autometa/examples-cafe-guide run features:standalone   # the standalone runtime
pnpm --filter @autometa/examples-cafe-guide run features:vitest
pnpm --filter @autometa/examples-cafe-guide run features:jest
pnpm --filter @autometa/examples-cafe-guide run features:playwright
pnpm --filter @autometa/examples-cafe-guide run features              # all four, one after the other
pnpm --filter @autometa/examples-cafe-guide run type-check
```

The café's API runs in the same process (`src/cafe-api/server.ts`), on loopback ports the operating system picks, so nothing
else needs to be running. Set `CAFE_URL` and `LOYALTY_URL` and the same scenarios run against real deployments.

A run is green and not silent, on purpose. Of its 25 scenarios:

| Outcome | Scenario | Why it is there |
| --- | --- | --- |
| passed, after a retry (**flaky**) | The loyalty service is slow to wake | The loyalty service answers 503 the first time it is asked about Sam. `test.retries: 2` runs the scenario again. |
| **held** by `autometa.quarantine.json` | Paying with a voucher (`vouchers.feature`) | The café answers 501 to a voucher, so the scenario fails, and an entry with an owner and a date says the run does not fail for it. |
| **pending** | Paying with a gift card | A step ends the scenario with `skip("...")`. |

## The tree

```text
examples/cafe-guide/
  autometa.config.ts          roots, test timeout and retries, modules, the ci profile
  .env  .env.ci               demo values (no real secret); `-e ci` adds .env.ci
  autometa.quarantine.json    the held scenario, with its owner and date
  openapi.json                the café's API, which `autometa coverage openapi` measures
  vitest.config.ts  jest.config.cjs  playwright.config.ts          one config file per host
  .github/workflows/features.yml                                    sharded run, report as an artefact
  src/
    suite.ts                  the root: env, {drink}, a matcher, state, fixtures (café API, tab, http)
    menu.ts                   the menu, written once
    cafe-api/server.ts        the café's two services
    features/                 every feature: the root's directly in it, one folder per group and module
    steps/                    the root's steps and hooks
    glue/                     the groups and modules, mirroring features/
      orders/                 a group: a slot, a seeded and a tagged Before hook, orders for a customer
        counter/              a module with no step code: the mapping `defineHttpSteps` reads
        takeaway/             a module with a phrase of its own
      loyalty/                a group that talks to a second service and needs its key
    lib/loyalty/              the class the loyalty group's fixture builds
  integration/                runs the guide's commands and compares them with outputs/; the one-job workflow of a how-to
  outputs/                    what each command prints, normalised: the text the guide shows
```

## Which file each chapter shows

A region is the text between `// #region <name>` and `// #endregion` (`# #region` in Gherkin and YAML). Regions nest; a block that
shows one leaves out the markers of the ones inside it. The chapters are the plan's chapters of the guide; the regions are what
each shows.

| Chapter | Files and regions |
| --- | --- |
| 2 Install and run a scenario | `src/features/opening.feature` (`opening-feature`); `src/steps/opening.steps.ts` (`opening-step`); the minimal root and config are written in the chapter (`file=none`); `integration/drafts/terrace.feature`; `outputs/run-opening.txt`, `run-undefined.txt` |
| 3 Write features in business language | `src/features/menu.feature` (`menu-outline`); `src/suite.ts` (`drink-type`); `src/menu.ts`; `src/steps/menu.steps.ts` (`menu-steps`); `outputs/run-menu.txt` |
| 4 Steps and the world | `src/steps/menu.steps.ts` (`table-step`, `doc-string-step`); `src/features/board.feature` (`menu-table`, `menu-doc-string`); `src/steps/payment.steps.ts` (`payment-pending-step`); `src/features/payment.feature` (`payment-pending`); `outputs/run-board.txt` |
| 5 Configuration and environment | `src/suite.ts` (`env`); `.env`, `.env.ci`; `autometa.config.ts` (`config-profile`); `src/features/environment.feature` (`env-scenario`); `src/steps/opening.steps.ts` (`env-step`); `integration/drafts/renamed.feature`; `outputs/run-renamed.txt`, `env-check-ci.txt` |
| 6 Call the API: the http fixture | `src/suite.ts` (`http-fixture`, `order-reply`); `src/steps/menu.steps.ts` (`menu-call-step`); `src/features/published-menu.feature` (`menu-call`); `src/steps/ordering.steps.ts` (`order-request`); `outputs/run-published-menu.txt`, `capture.txt` |
| 7 Assert with ensure | `src/suite.ts` (`matcher`); `src/steps/matching.steps.ts` (`menu-matcher-step`); `src/features/matching.feature` (`menu-matcher`); `integration/drafts/five-drinks.feature`; `outputs/run-matching.txt`, `run-five-drinks.txt` |
| 8 Share values between steps: state | `src/suite.ts` (`state`); `src/steps/ordering.steps.ts` (`order-when`, `order-remember`, `order-then`, `order-collect`, `order-fresh`); `src/features/ordering.feature` (`ordering-first`); `src/features/collecting.feature` (`ordering-collect`, `ordering-fresh`); `integration/drafts/collect-first.feature`; `outputs/run-ordering.txt`, `run-collecting.txt`, `run-unset-slot.txt` |
| 9 Fixtures and scopes | `src/suite.ts` (`fixtures`, `cafe-fixture`, `tab-fixture`, `http-fixture`); `src/steps/tab.steps.ts` (`tab-steps`); `src/features/tabs.feature` (`tab-scenarios`); `src/cafe-api/server.ts`; `outputs/run-tabs.txt` |
| 10 Groups and modules | `autometa.config.ts` (`config-roots`, `config-groups`); `integration/drafts/imports.json`; `src/glue/orders/node.ts` (`orders-node`), `orders.steps.ts` (`orders-steps`); `src/features/orders/orders.feature`; `src/glue/orders/takeaway/` (`takeaway-node`, `takeaway-steps`); `src/features/orders/takeaway/takeaway.feature`; `src/glue/loyalty/node.ts` (`loyalty-node`), `loyalty.steps.ts` (`loyalty-steps`); `src/lib/loyalty/loyalty-cards.ts`; `src/features/loyalty/loyalty.feature`; `outputs/tree-groups.txt`, `capture-loyalty.txt`, `list-groups.txt`, `run-groups.txt` |
| 11 Hooks and tags | `src/steps/hooks.steps.ts` (`hook-before-all`, `hook-before`, `hook-after`); `src/glue/orders/orders.steps.ts` (`orders-before`, `orders-tagged-before`); `src/features/orders/customers.feature` (`orders-walk-in`, `orders-tagged`); `integration/drafts/regular-bill.feature`, `terrace-winter.feature`; `outputs/run-regular-bill.txt`, `run-tags.txt`, `run-skip.txt` |
| 12 HTTP steps without step code | `src/features/orders/counter/counter.feature`; `src/glue/orders/counter/counter.pack.ts` (`counter-head`, `counter-take`, `counter-checks`, `counter-lookup-actions`), `node.ts` (`counter-node`); `openapi.json`; `autometa.config.ts` (`config-mask`); `integration/drafts/wrong-name.feature`; `outputs/run-counter.txt`, `run-wrong-name.txt` |
| 13 Check before you run | `integration/drafts/phone.feature`, `no-loyalty-key.env`; `outputs/verify.txt`, `steps.txt`, `env-check.txt`, `verify-out-of-scope.txt`, `preflight-strict.txt`, `env-check-no-key.txt` |
| 14 Choose a host | `autometa.config.ts` (`config-runner`); `vitest.config.ts`, `jest.config.cjs`, `playwright.config.ts`, `src/features.spec.ts` (`vitest-config`, `jest-config`, `playwright-config`, `playwright-spec`); `outputs/host-vitest.txt`, `host-jest.txt`, `host-playwright.txt`, `run-workers.txt` |
| 15 Retries, repeats and quarantine | `autometa.config.ts` (`config-test`); `src/glue/loyalty/loyalty.steps.ts` (`loyalty-flaky`); `src/features/loyalty/waking.feature` (`loyalty-flaky-feature`); `src/features/vouchers.feature` (`payment-voucher`); `src/steps/payment.steps.ts` (`payment-voucher-step`); `autometa.quarantine.json`; `integration/drafts/stale.quarantine.json`; `outputs/run-flaky.txt`, `run-repeat.txt`, `run-held.txt`, `run-stale-entry.txt` |
| 16 Run in CI | `.github/workflows/features.yml` (`ci-head`, `ci-plan`, `ci-features`, `ci-upload`); `outputs/list-shards.txt`, `run-ci-profile.txt` |
| 17 Read the report | `.github/workflows/features.yml` (`ci-report`); `outputs/run-messages.txt`, `coverage.txt`, `report-guide.txt`, `report-again.txt` |
| 18 Where next | none: links only |

The how-to "Run in GitHub Actions" shows `integration/how-to/one-job.yml` (the suite in one job) and then the whole of
`features.yml`. The landing page shows `src/features/ordering.feature`, the `order-first` region of `src/steps/ordering.steps.ts`
and `outputs/run-ordering.txt`.

The Quick start and chapter 2 build `integration/starter/` (the `package.json`, `tsconfig.json`, config and root of a project with one
feature), and `run-opening` and `run-undefined` run on exactly those files, so the first page of the guide is a project that runs.

Chapter 1 shows `outputs/tree.txt`, the project as the integration test lists it, and `outputs/run-standalone.txt`, the whole run.
A command that fails on purpose (an undefined step, a menu count that does not add up, a slot nobody set) runs on a copy of the project
with a file from `integration/drafts/` added, so the finished project stays green and the page can show the draft as a real file.

Each chapter adds files or adds to files. Where the finished project holds a line an earlier chapter has not met (the café's API
is started by a worker fixture from chapter 6 on, and chapter 9 explains why), the chapter shows the region and says what it is.

## How a guide block names its code

A block in `documentation/website/docs/guide/` says in its fence which file it shows. Docusaurus ignores the extra words.

````md
```ts title="src/steps/ordering.steps.ts" file=examples/cafe-guide/src/steps/ordering.steps.ts region=order-request
const response = await http.route("orders").data({ drink: name }).returns<OrderReply>().post();
```
````

- `file=` is a path from the repository root. Without `region=` the block shows the whole file.
- A block that shows a command's output says `output=<id>` instead, and shows `outputs/<id>.txt`.
- A `ts`, `tsx`, `gherkin`, `json` or `yaml` block with no `file=` fails the check. `file=none reason="..."` is for a form the
  finished project no longer has, and only a block listed in `FILE_NONE_ALLOWED` (`scripts/doc-snippets.ts`) may use it.

```bash
pnpm docs:snippets           # check every block of the guide against the example
pnpm docs:snippets --write   # rewrite the blocks that differ
```

`pnpm test` runs the same check (`scripts/doc-snippets.spec.ts`), and the same spec fails when a region the guide names is renamed
or removed here. So a change to this project that changes what a chapter shows is one command away from a green build:
change the example, run `pnpm docs:snippets --write`, commit the pages.

## The output the guide shows

`integration/outputs.test.ts` runs each command of `integration/commands.ts` on this project and compares what it prints, with
timings and the project's revision made steady, with `outputs/<id>.txt`. A change to the café that changes the output fails it, and
the author regenerates:

```bash
CAFE_GUIDE_WRITE_OUTPUTS=1 pnpm --filter @autometa/examples-cafe-guide run test:integration
```

## Things in this project that are there for a reason

- The client takes its OpenAPI document by name: `spec: "cafe"` in the `http` fixture is the `openapi.specs.cafe` of the config, which
  Autometa reads from the project's folder on every host, once per process. The hash is the one `autometa coverage openapi`
  computes for the same file, so the coverage command counts the calls.
- The loyalty group clears the spec with `.withSpec(null)`: its paths are not the café's.
- The tab is a scenario fixture, the café API and the HTTP client are worker fixtures: a `BeforeAll` hook, which runs once per worker,
  reads the client like a step does, so even the health check goes through it and is recorded like any call. Nothing here uses a run-scoped fixture or `BeforeRun`, which load
  only on the standalone runtime.
- `.env` and `.env.ci` hold demo values made up for this example. A real secret is never in a committed file.
