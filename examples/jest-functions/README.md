# Jest Functions Example

This example runs the Brew Buddy feature catalogue as a **suite tree** on Jest: one root (`src/suite.ts`) that declares the
parameter types, the assertion facets, the state a scenario shares between steps and the fixtures, and step files that
add their steps to it. `@autometa/jest-transformer` turns each `.feature` file into a Jest test file. See
[Write a project as a suite tree](../../documentation/website/docs/getting-started/suite-tree.md) and the smaller
[`suite-tree-cafe`](../suite-tree-cafe) example for the tree itself, and [`vitest-functions`](../vitest-functions) for the
same tree on Vitest, with more playbooks.

## Setup

```bash
pnpm install
```

## Running Tests

### Feature Tests (Gherkin)

```bash
pnpm features
```

The script starts the Brew Buddy API (`examples/.api`) when nothing answers on `http://127.0.0.1:4000` (set
`AUTOMETA_SKIP_EXAMPLES_API=1` to use one you started yourself, and `BREW_BUDDY_BASE_URL` to aim at another), then runs
`jest --config jest.config.cjs`. To run one file, pass it through: `pnpm features features/regex-names/case+1.feature`.

### Unit Tests

```bash
pnpm test
```

### Type check

```bash
pnpm type-check
```

The suite tree needs TypeScript 5 (its types use `const` type parameters), so this package's `typescript` is `5.4.5`, as in
the other examples.

## How It Works

1. **autometa.config.ts** - lists the feature root and the step files: `src/suite.ts`, then every file in `src/steps`
2. **jest.config.cjs** - configures Jest to use `@autometa/jest-transformer` for `.feature` files
3. **src/suite.ts** - the root of the tree: `defineSuite({ ... })`, and the `Given`, `When`, `Then` and hooks the step files use
4. **src/steps/** - the steps, one file per area of the API
5. **features/** - the Gherkin feature files (including `regex-names/`, which holds file names with regular-expression characters)

| Builder (before) | Suite tree (now) |
| --- | --- |
| `CucumberRunner.builder().withWorld(...).app(CompositionRoot)` | `defineSuite({ ... })` in `src/suite.ts` |
| `world.scenario.*` | state slots (`scenarioSlots` in `src/world.ts`): `world.state.order` |
| `world.aliases`, `world.lifecycle` | `app.shared`, a feature-scoped fixture |
| `world.app` (client, memory, stream manager, tag registry) | fixtures `app.client`, `app.memory`, `app.streamManager`, `app.tags` |
| `world.baseUrl` | `env.BREW_BUDDY_BASE_URL` |
| `.assertionPlugins({ response, json })` | `assertions.matchers: { ...httpMatchers }` for the HTTP checks, so `world.ensure(requireResponse(world.app.client)).toHaveStatus(200)` and `.not.toHaveStatus(404)` in place of a `hasStatusNot`; `assertions.facets: { json }` for the body |
| `BeforeScenario`, `AfterScenario` | `Before`, `After` (the stream manager closes itself with `cleanup.add`) |
| `world.runtime.requireTable("horizontal")` | `{ table: tableOf() }` in the step's options, and `world.table.hashes()` (`tableOf` comes from `src/suite.ts`) |

A slot that may be absent is read with `recall(world.state, "order")`, which gives `undefined`, or asked with
`world.state.has("order")`. Reading an empty slot directly throws `AM2507`.

What the tree cannot express yet is listed in [`vitest-functions`](../vitest-functions/README.md#what-has-no-tree-equivalent-yet): a regular-expression step text, the scenario in a
parameter type's transformer. Here both apply (`src/steps/requests.ts`, `src/steps/menu.ts`). `AfterStep` reads `step.status`, which
`features/http/lifecycle-hooks.feature` checks.

## Playbook: ensure matchers on API responses

`features/assertions/ensure-matchers.feature` with steps in
`src/steps/ensure-matchers.ts` is the Jest copy of the vitest-functions
playbook. It runs the same scenarios against the Brew Buddy API:
`toMatchObject` partial matches and diffs, `toHaveProperty` paths,
`rejects.toThrow` on a 404 from the HTTP client, `toThrow` on a synchronous
helper, and `toBe` comparing literal unions with plain step values. Failure
scenarios capture the `EnsureError` with `src/utils/expect-failure.ts` and check
the message. See `examples/vitest-functions/README.md` for the scenario to
behaviour table and adoption code.

## Key Differences from Vitest

- Uses CommonJS Jest config (`.cjs`) for compatibility
- Uses `ts-jest` for TypeScript transformation
- Uses `@autometa/jest-executor` instead of `@autometa/vitest-executor`
