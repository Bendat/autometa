---
"@autometa/openapi": patch
---

fix(openapi): schema bundling, model and generated types follow the specification more closely

- Bundling: an alias that adds constraints (`Positive: { $ref: ./number.json, minimum: 1 }`) no longer stands for the file, so a plain reference to it keeps its meaning. `x-*` entries of `paths` and callbacks are data. `$anchor` references resolve. `discriminator.mapping` references move with the schemas they name. A property named `__proto__` survives. A literal `%` in a path round-trips through pointers.
- Model: a path item that is a reference points its children at the target; declared `operationId`s are reserved before ids are derived, so acceptance does not depend on path order; a `description` beside a `$ref` is kept.
- Validation: a rule broken only through `not` or `oneOf` is still reported; two `anyOf`s in an `allOf` each keep their message.
- Standalone JSON Schema: a pointer below a component keeps its tail, schemas outside `components.schemas` are collected, property names such as `default` are walked, and component names such as `constructor` get a definition.
- Generated types: `$ref` with sibling constraints is an intersection; `prefixItems` tuples follow `minItems`, `maxItems` and `items`.
