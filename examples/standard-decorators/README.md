# Standard decorators example: a till

A step file's class that uses standard (TC39) decorators and an `accessor` field, run by the standalone runtime, Vitest,
Jest and Playwright. It needs no `experimentalDecorators`, no `reflect-metadata` and no network access.

```
src/
  decorators.ts               `@labelled("Till")` on a class and `@audited` on an `accessor` field, written for this example;
                              each throws when a compiler calls it as a legacy decorator, so a host that compiles the file
                              as legacy decorators fails the run
  till.ts                     the decorated class
  cashier.ts                  a class provided as a fixture (`provide(Cashier)`): `@injectable()` and `@inject(Receipts)` on a
                              private `accessor`, which needs the decorator metadata Autometa defines (`Symbol.metadata`)
  suite.ts                    the root: the steps that read the class back
  features/decorated-fixtures.feature
  features.spec.ts            Playwright: imports the feature file
```

```bash
pnpm run features              # all four hosts, one after the other
pnpm run features:standalone   # autometa run --standalone
pnpm run features:vitest       # Vitest 4 on Vite 7 (the rest of the workspace is on Vitest 1.4)
pnpm run features:jest         # Jest, compiling TypeScript with the compiler's own transpiler
pnpm run features:playwright   # Playwright with the Autometa loader
pnpm run type-check            # TypeScript 5.4
```

How each host compiles a decorated file:

| Host | Compiler | How decorators reach Node |
| --- | --- | --- |
| Standalone (`autometa run`) | esbuild, bundled by `@autometa/cli` | esbuild lowers decorators and `accessor` for any target below `esnext` (the default is `node20`). The preflight, which reads step files before the run, hands a file with decorators to the same esbuild |
| Vitest | Vite's esbuild (Vite 5.3 or later) | The Autometa plugin asks for `target: "es2022"` so esbuild lowers them |
| Jest | the project's own TypeScript transform (`ts-transform.cjs`) | TypeScript 5 emits standard decorators when `experimentalDecorators` is off |
| Playwright | Playwright's own Babel transform | Playwright lowers them itself |

A project whose `tsconfig.json` sets `experimentalDecorators: true` gets legacy decorators from esbuild, as it does from
`tsc`. Decorators written for the standard form do not run under it, so the decorators here check for the `context`
argument.
