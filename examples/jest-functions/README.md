# Jest Functions Example

This example demonstrates using Autometa with Jest as the test runner.

## Setup

```bash
pnpm install
```

## Running Tests

### Feature Tests (Gherkin)

```bash
pnpm features
```

### Unit Tests

```bash
pnpm test
```

## How It Works

1. **autometa.config.ts** - Configures where to find features and step definitions
2. **jest.config.cjs** - Configures Jest to use `@autometa/jest-transformer` for `.feature` files
3. **src/step-definitions.ts** - Contains step definitions using the fluent builder pattern
4. **.features/** - Contains Gherkin feature files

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
