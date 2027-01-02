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

A run is green and not silent, on purpose. Of its 26 scenarios:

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
    suite.ts                  the root: env, {drink}, matchers, state, fixtures (café API, tab, http)
    menu.ts                   the menu, written once
    cafe-api/server.ts        the café's two services
    features/                 every feature: the root's directly in it, one folder per group and module
    steps/                    the root's steps and hooks
    glue/                     the groups and modules, mirroring features/
      orders/                 a group: a slot, a seeded and a tagged Before hook, orders for a customer
        counter/              a module with no step code: the mapping `defineHttpSteps` reads
        takeaway/             a module with a phrase of its own
      loyalty/                a group that talks to a second service and needs its key
    lib/tab.ts                the class the tab fixture builds
    lib/loyalty/              the class the loyalty group's fixture builds
  integration/                runs the guide's commands and compares them with outputs/; the one-job workflow of a how-to
                              stages/: the files that grow, as each chapter leaves them
                              checkpoints.test.ts: the guide followed from an empty folder
  outputs/                    what each command prints, normalised: the text the guide shows
```

## Which file each chapter shows

A chapter shows every file it adds or changes, whole: a block with no `region=`. A block with one is an excerpt of a file the
reader has. A file that changes from chapter to chapter (`src/suite.ts`, `autometa.config.ts` and a few step files) is kept in
`integration/stages/<name>/` as it stands part of the way through, and every line of a stage is a line of the finished file.
`integration/checkpoints.test.ts` builds a clean folder from what the chapters up to each one show, then type-checks, verifies
and runs it.

| Chapter | What it adds |
| --- | --- |
| 2 Install and run a scenario | `integration/starter/`, `src/features/opening.feature`, the first step |
| 3 Write features in business language | `menu.feature`, `{drink}`, the menu steps |
| 4 Steps and the world | `board.feature`, `payment.feature` |
| 5 Configuration and environment | `.env`, `.env.ci`, `environment.feature`, the `ci` profile |
| 6 Fixtures and scopes | the café and tab fixtures, `src/lib/tab.ts`, `tabs.feature` |
| 7 Call the API: the http fixture | the `http` fixture, `openapi.json`, `openapi.specs`, `published-menu.feature` |
| 8 Share values between steps: state | the order slot, `ordering.feature`, `collecting.feature` |
| 9 Assert with ensure | the matchers, `matching.feature` |
| 10 Groups and modules | `modules.discover`, the `orders` group and its `takeaway` module |
| 11 A second service | the `loyalty` group and `LoyaltyCards` |
| 12 Hooks and tags | `customers.feature`, the hooks |
| 13 HTTP steps without step code | the `counter` module's mapping, `reporting.mask` |
| 14 Check before you run | nothing: drafts only |
| 15 Retries, repeats and quarantine | `waking.feature`, `vouchers.feature`, the quarantine file |
| 16 Choose a host | the Vitest, Jest and Playwright files |
| 17 Run in CI | `.github/workflows/features.yml` |
| 18 Read the report | the workflow's report step |
| 19 Where next | nothing: links only |

The how-to "Run in GitHub Actions" shows `integration/how-to/one-job.yml` (the suite in one job) and then the whole of
`features.yml`. The landing page shows `src/features/ordering.feature`, the `order-first` region of `src/steps/ordering.steps.ts`
and `outputs/run-ordering.txt`.

The Quick start and chapter 2 build `integration/starter/` (the `package.json`, `tsconfig.json`, config and root of a project with one
feature), and `run-opening` and `run-undefined` run on exactly those files, so the first page of the guide is a project that runs.

Chapter 1 shows `outputs/tree.txt`, the project as the integration test lists it, and `outputs/run-standalone.txt`, the whole run.
A command that fails on purpose (an undefined step, a menu count that does not add up, a slot nobody set) runs on a copy of the project
with a file from `integration/drafts/` added, so the finished project stays green and the page can show the draft as a real file.

## How a guide block names its code

A block in `documentation/website/docs/guide/` says in its fence which file it shows. Docusaurus ignores the extra words.

````md
```ts title="src/steps/ordering.steps.ts" file=examples/cafe-guide/src/steps/ordering.steps.ts region=order-then
Then("the café accepts the order", ...);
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

## The load

`load/` is a load of the same café, with a config, a root, steps and two features of its own, so that the guide's project stays as the
guide shows it. It starts the café on a fixed loopback port, which is the only origin its `perf.targets` lists, and runs for about half
a minute. From this folder, after a build:

```bash
pnpm exec autometa perf -c load/autometa.config.ts -e load
```

The docs site publishes its report ([Sample reports](../../documentation/website/docs/reference/technical/sample-reports.md)), and
`integration/load.test.ts` runs it.

## Things in this project that are there for a reason

- The client takes its OpenAPI document by name: `spec: "cafe"` in the `http` fixture is the `openapi.specs.cafe` of the config, which
  Autometa reads from the project's folder on every host, once per process. The hash is the one `autometa coverage openapi`
  computes for the same file, so the coverage command counts the calls.
- The loyalty group clears the spec with `.withSpec(null)`: its paths are not the café's.
- The tab is a scenario fixture, the café API and the HTTP client are worker fixtures: a `BeforeAll` hook, which runs once per worker,
  reads the client like a step does, so even the health check goes through it and is recorded like any call. Nothing here uses a run-scoped fixture or `BeforeRun`, which load
  only on the standalone runtime.
- `.env` and `.env.ci` hold demo values made up for this example. A real secret is never in a committed file.
