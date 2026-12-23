---
"@autometa/injection": patch
---

A token for a primitive, such as `createToken<string>("currency")`, type-checks wherever an identifier is taken: in `deps`, in `props`, and in `Inject` and `LazyInject`. A bare `Identifier` now means an identifier for any type (`Identifier<unknown>`), where it meant one for an object, so an identifier read back from a binding or an error resolves as `unknown`.
