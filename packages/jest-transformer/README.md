# @autometa/jest-transformer

Jest transformer for Autometa - transforms `.feature` files into Jest test suites.

## Installation

```bash
npm install -D @autometa/autometa @autometa/jest-transformer jest
```

A project lists `@autometa/autometa`, this package and Jest, and whatever its own files import. The transformer depends on `@autometa/jest-executor` and `@autometa/runner`, which the module it generates for a feature file calls, so you do not list them. Jest's `testMatch` must cover the folders in `roots.features`. See [What to list](https://bendat.github.io/autometa/docs/reference/api/packages-and-imports#what-to-list).

## Usage

Configure Jest to use the transformer for `.feature` files:

```javascript
// jest.config.js
module.exports = {
  transform: {
    "^.+\\.feature$": "@autometa/jest-transformer"
  },
  testMatch: ["**/*.feature"],
  // Required for TypeScript step definitions
  moduleFileExtensions: ["ts", "tsx", "js", "jsx", "feature"]
};
```

## Configuration

The transformer reads from `autometa.config.ts` (or `.js`, `.mjs`, etc.) in your project root.

```typescript
// autometa.config.ts
import { defineConfig } from "@autometa/config";

export default defineConfig({
  roots: {
    features: ["./features"],
    steps: ["./src/step-definitions.ts"]
  }
});
```

### Transformer Options

You can pass options to the transformer:

```javascript
// jest.config.js
module.exports = {
  transform: {
    "^.+\\.feature$": [
      "@autometa/jest-transformer",
      {
        configPath: "./custom-autometa.config.ts"
      }
    ]
  }
};
```

## How It Works

The transformer:

1. Reads your `autometa.config.ts` to locate step definition files
2. Parses the Gherkin feature file
3. Generates Jest test code that:
   - Imports your step definitions
   - Creates `describe` blocks for features
   - Uses `@autometa/jest-executor` (through the transformer's own `runtime` module) to run scenarios

## License

MIT
