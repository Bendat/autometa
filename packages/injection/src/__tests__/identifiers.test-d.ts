import { describe, expectTypeOf, it } from "vitest";

import { createContainer, createDecorators, createToken, getIdentifierName } from "../index";
import type { Identifier, InjectableOptions, PropertyDep, RegistrationOptions, Token } from "../index";

const Currency = createToken<string>("currency");
const Price = createToken<number>("price");
const Open = createToken<boolean>("open");

class Till {
  currency = "";
  constructor(readonly price: number) {}
}

describe("a token for a primitive", () => {
  it("is an identifier", () => {
    expectTypeOf(Currency).toEqualTypeOf<Token<string>>();
    expectTypeOf<Token<string>>().toMatchTypeOf<Identifier>();
    expectTypeOf<Token<number>>().toMatchTypeOf<Identifier>();
  });

  it("is listed in deps, beside classes and strings", () => {
    const options: RegistrationOptions = { deps: [Currency, Price, Open, Till, "till"] };
    createContainer().registerClass(Till, { deps: [Price] });
    const injectable: InjectableOptions = { deps: [Price] };
    void [options, injectable];
  });

  it("names a property to set", () => {
    createContainer().registerClass(Till, { props: { currency: Currency } });
    createContainer().registerClass(Till, { props: { currency: { token: Currency, lazy: true } } });
    const dep: PropertyDep = { property: "currency", token: Currency };
    const { Inject, LazyInject } = createDecorators(createContainer());
    Inject(Currency);
    LazyInject(Currency);
    void dep;
  });

  it("keeps its type when resolved", () => {
    expectTypeOf(createContainer().resolve(Currency)).toEqualTypeOf<string>();
    expectTypeOf(getIdentifierName).toBeCallableWith(Currency);
  });

  it("leaves out what is no identifier", () => {
    // @ts-expect-error -- a number is not an identifier
    const options: RegistrationOptions = { deps: [42] };
    void options;
  });
});
