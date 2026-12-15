---
title: "Compose fixtures from classes"
sidebar_label: "Compose fixtures from classes"
description: "Write a fixture as a class with declared dependencies, and let the node only wire it."
slug: /how-to/steps-and-data/compose-fixtures-from-classes
---

# Compose fixtures from classes

A fixture can be a class that says what it needs, so the node that declares it only wires, and the steps that read it only say what they expect. This page moves the café's `bills`, `tabs` and `technical` fixtures from closures in a node to classes in files of their own.

## Before you start

You have a [suite tree](../../guide/suite-tree.md) with a node that declares [fixtures](../../reference/api/suite-tree-api.md#fixtures), and at least one fixture a class would read better than a closure: a client with methods, something that must be opened and closed. A class gives you the same scopes, laziness and teardown as a closure does, because it runs on the same engine.

## 1. Name what a class can depend on

A class lists its dependencies, so a dependency needs a name the class can write. A class is its own token. A fixture of a node, or a member of a world (`env`, `cleanup`, `scenario`), is reached by a token typed from the node. Keep the tokens of a node in one file, and import the node as a type only, so the classes the node provides can import the tokens without an import cycle.

```ts title="src/tokens.ts" file=examples/suite-tree-cafe/src/tokens.ts region=tokens
// One line a name: the token goes in a class's `static deps`, its type is what the constructor takes.
export const http = named<typeof root>()("http");
export type Http = Provided<typeof http>;
export const env = named<typeof root>()("env");
export type Env = Provided<typeof env>;
export const stub = named<typeof root>()("stub");
export type Stub = Provided<typeof stub>;
export const scenario = named<typeof root>()("scenario");
export type Scenario = Provided<typeof scenario>;
```

`Provided<typeof token>` is the type a token stands for, so a class takes `env: Env` and not a hand-written shape of the env it reads. The file keeps one line a name, as the comment in it says. `named<typeof root>()("nope")` is a compile error: the name must be a fixture of the node or a member of its world. When the fixture belongs to the node that provides the class, `token<HttpClient>("loyaltyApi")` takes a type you write instead, which keeps the types from referring to themselves.

## 2. Write the class

A class lists its dependencies as `static deps`, in the order of its constructor's parameters (or of `static create`, below). The compiler checks the list against the constructor: a dependency out of order, missing or of the wrong type is an error at the `provide` call that names the class.

```ts title="src/groups/api/bills/bills-client.ts" file=examples/suite-tree-cafe/src/groups/api/bills/bills-client.ts region=class
export class BillsClient {
  static deps = [http] as const;

  constructor(private readonly http: Http) {}

  /** What the bills service says is owed. The module's `http` already ends in `/bills`, so the route is `total`. */
  async total(): Promise<{ readonly total: number; readonly path: string }> {
    const response = await this.http.route("total").returns<{ total: number; path: string }>().get();
    return response.data;
  }
}
```

The class is still a class: `new BillsClient(fakeHttp)` in a unit test needs no node and no container.

A class may say more about itself, and the engine does the rest.

| The class has | The engine |
| --- | --- |
| `static scope = "worker" as const` | builds one instance for the scope (`scenario` when it says nothing; `run` is refused, because an instance is not [data](../../reference/api/suite-tree-api.md#a-run-fixtures-value-is-data)) |
| `static create(...deps)` | calls it instead of `new` and awaits it before anything reads the instance. Its parameters are what `deps` must match, and the constructor may be private, so a class that must sign in or connect is built whole and holds `readonly` fields |
| `dispose()` or `[Symbol.asyncDispose]()` | calls it when the scope ends, before it ends what the class was built from |

A class that signs in once for each feature file says so with `static scope` and a `create` that does the sign-in, and a class that closes something when the scenario ends has one method. What `create` opens before it fails is `create`'s to close: an instance that was never made has nothing for the engine to dispose.

```ts title="src/groups/api/technical/barista-session.ts" file=examples/suite-tree-cafe/src/groups/api/technical/barista-session.ts region=class
export class BaristaSession {
  static scope = "feature" as const;
  static deps = [env, stub] as const;

  static async create(env: Env, stub: Stub): Promise<BaristaSession> {
    const signIn = HTTP.create({ baseUrl: env.CAFE_URL ?? stub.url, headers: { "api-key": env.CAFE_API_KEY } });
    const signedIn = await signIn.route("auth", "tokens").data({ user: "maya" }).returns<{ token: string }>().post();
    // A token is a credential the env does not declare: register it, so output and reports show ‹BARISTA_TOKEN›.
    registerSecrets({ BARISTA_TOKEN: signedIn.data.token });
    return new BaristaSession(signedIn.data.token);
  }

  private constructor(readonly token: string) {}
}
```

```ts title="src/groups/api/tabs/tab.ts" file=examples/suite-tree-cafe/src/groups/api/tabs/tab.ts region=class
export class Tab {
  static deps = [scenario] as const;

  readonly name: string;

  constructor(scenario: Scenario) {
    this.name = scenario.name;
  }

  dispose(): void {
    sightings.closedTabs.push(this.name);
  }
}
```

## 3. Wire it in the node

`provide(Class)` declares the fixture. The node says which fixtures it has and in which layer; what each one reads is on the class.

```ts title="src/groups/api/bills/node.ts" file=examples/suite-tree-cafe/src/groups/api/bills/node.ts region=wiring
fixtures({ layers, override }) {
  return layers(
    { http: override(({ http }) => http.route("bills")) },
    { billsClient: provide(BillsClient) }
  );
},
```

The class reads what its layer sees. `BillsClient` asks for `http`, and in the bills module `http` is the overridden client, so the class is built with the one that ends in `/bills`. A class a node provides must come in a layer after the classes it reads; one in the same layer, or one nothing provides, is refused when the node is declared, with the layer to put it in ([AM2514](../../reference/technical/error-codes.md#am2514)).

A step reads the instance as it reads any fixture, and says what it expects:

```ts
Then("the bills client reads a total of {int} at {string}", async (total: number, path: string, { app, ensure }) => {
  ensure(await app.billsClient.total()).toEqual({ total, path });
});
```

## 4. Keep a function where a function is the right shape

Not every fixture is a class. A client derived from another (`http.with(...)`) is a function of the clients it comes from, and `provide.factory` gives it the same declared dependencies:

```ts title="src/groups/api/node.ts" file=examples/suite-tree-cafe/src/groups/api/node.ts region=wiring
fixtures({ layers }) {
  return layers(
    { loyaltyApi: provide.factory(loyaltyClient, { deps: [http, env, stub] }) },
    { loyaltyCards: provide(LoyaltyCards) }
  );
},
```

`provide.factory` and `provide` are not a replacement for the closure: `fixture(({ http }) => ...)` stays, and is the right form for a value of two lines that nothing else reads. Classes, `provide.factory` and closures are the same fixtures in the same layers, and they read each other. Use the form that reads best for each.

## Check it worked

Run the café on each host. The scenarios of the `bills`, `tabs` and `technical` modules read the classes:

```shell
pnpm --filter @autometa/examples-suite-tree-cafe run features:vitest
```

## Decorators

`@injectable({ deps, scope })` is the same declaration written on the class, and `@inject(dep) accessor field` gives a field a dependency once the instance is built (so, unlike a constructor parameter, not inside the constructor, and it works with a `static create` that awaits before `new`). `@inject` works on a private accessor (`@inject(Till) accessor #till`) as on a public one. Decorator metadata is what tells the class decorator which accessors the class has, and Node has no `Symbol.metadata`, so Autometa defines it when `@inject` loads (as `Symbol.for("Symbol.metadata")`, the symbol esbuild uses; one a polyfill already has is kept). A compiler that still gives no metadata cannot find a private accessor, and refuses it with [AM2502](../../reference/technical/error-codes.md#am2502): compile with TypeScript 5.2 or later or esbuild 0.21 or later, or make the accessor public. A subclass takes what its base declares, as it takes `static deps` and `static scope`: at each class, its decorator and its own statics are looked at before its base, the nearest declaration of the deps and of the scope wins, and the `@inject` fields of the whole chain are given. A class says its deps (or its scope) once: both in `@injectable` and as a static is [AM2502](../../reference/technical/error-codes.md#am2502). They are [standard decorators](https://github.com/tc39/proposal-decorators) (TypeScript 5, `experimentalDecorators` off, no `reflect-metadata`), and they need a compiler that handles them, which not every host's does:

| Host | Class decorator | `accessor` field |
| --- | --- | --- |
| Jest (TypeScript's compiler) | works | works |
| Playwright | works | works |
| Vitest | fails to load the file | fails to load the file |
| Standalone | refused with [AM2502](../../reference/technical/error-codes.md#am2502), which says the compiler did not call the decorator the standard way | fails to parse |

`static deps` works on every host, and is what the café uses. Prefer it until your hosts compile standard decorators; `@injectable` and `provide` read the same declaration. The scope in a decorator is applied when the fixture is built, but the fixture's type takes its scope from `static scope` or from `provide(Class, { scope })`, which a decorator cannot change.

## Related

- [Fixtures](../../reference/api/suite-tree-api.md#fixtures) lists the scopes, layers and errors.
- [Classes as fixtures](../../reference/api/suite-tree-api.md#classes-as-fixtures) lists `provide`, `provide.factory`, `named`, `token` and the decorators.
