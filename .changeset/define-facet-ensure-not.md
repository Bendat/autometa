---
"@autometa/suite-tree": major
"@autometa/autometa": major
---

`defineFacet`, `ensure.not.<facet>` and `ctx.world`: a facet is declared with `defineFacet((ctx) => ({ ...methods }))`, the only way to declare one, and `@autometa/autometa` exports `defineFacet` and the `FacetContext` type.

- `ensure.<facet>` is the factory's result with `isNot: false` and `ensure.not.<facet>` its result with `isNot: true`. The context's `ensure` is this world's own (it follows the node's mode, so a soft node collects), and under `not` it is already negated (`ensure(x)` is `ensure(x).not`), so a facet written on it negates with no code of its own. `ensure.always` is never negated, for a precondition. The factory runs lazily, once for each world and polarity. `Ensure<M, Fa>` gains `not`.
- `ctx.world` is the world `ensure` belongs to: the running step's or hook's. The facet types it by annotating the context with what it needs, `defineFacet(({ world }: FacetContext<{ app: { client: Client } }>) => ...)`, without naming the suite's own world (which would be a circular initializer for a facet declared on the root). The node that declares the facet is checked against the need, as a step pack's `need<T>()` is: where it does not provide it, using `ensure.<facet>` is a compile error that names the facet and what is missing. With no annotation `world` is `{}`.
- `not`, `soft`, `all`, `eventually`, `always`, `world` and `http` cannot be facet names (compile error, and AM2502).

**Breaking:** a plain object in `assertions.facets` is refused with AM2502 and a message that says to wrap it in `defineFacet`. A facet's `...Not` method is replaced by `ensure.not.<facet>`, and a facet that read the running world through `node.current()` reads `ctx.world` instead. The refusal is marked `major` for `@autometa/suite-tree` as the repository does for a deliberate break of that package (its version is `0.0.0` and it is internal); `@autometa/autometa` gains exports and is `minor`.
