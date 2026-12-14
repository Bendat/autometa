---
"@autometa/autometa": minor
"@autometa/suite-tree": minor
---

Fixtures can be classes with declared dependencies. `provide(Class)` declares a class as a fixture, with its dependencies as `static deps = [Till, http] as const`: the compiler checks the list against the constructor's parameters, and the class is built when something reads it, after its dependencies are built and awaited. `init()` is awaited before the instance is readable, and `dispose()` or `[Symbol.asyncDispose]()` runs when the scope ends. A class may have a `static create(...deps)`, called instead of `new` and awaited, so an instance that needs an async step is built whole. `provide.factory(fn, { deps })` is the same for a function, `named(node, "http")` and `token<T>("name")` name a fixture or a world member as a dependency, `Provided<typeof token>` is the type a token stands for, and `@injectable({ deps, scope })` and `@inject(dep) accessor` are optional standard decorators. Scopes, laziness and teardown order are the fixture engine's own, and the closure forms (`fixture`, `override`, plain factories) are unchanged.
