import { describe, expect, it } from "vitest";

import { Container } from "../../container";
import { Scope, UnregisteredDependencyError, createToken } from "../../types";

class Till {
  disposals = 0;

  dispose(): void {
    this.disposals += 1;
  }
}

class Barista {
  constructor(readonly till: Till) {}
}

const singleton = { scope: Scope.SINGLETON };

describe("a singleton belongs to the container it is registered on", () => {
  it("gives the parent and every descendant the one instance", () => {
    const parent = new Container().registerClass(Till, singleton) as Container;
    const child = parent.createChild();
    const grandchild = child.createChild();
    const sibling = parent.createChild();

    const first = grandchild.resolve(Till);

    expect(child.resolve(Till)).toBe(first);
    expect(sibling.resolve(Till)).toBe(first);
    expect(parent.resolve(Till)).toBe(first);
  });

  it("does the same for a factory, a token and a value", () => {
    const Menu = createToken<{ items: string[] }>("menu");
    const parent = new Container();
    parent.registerFactory("order", () => ({ drink: "Latte" }), singleton);
    parent.registerToken(Menu, () => ({ items: ["Latte"] }), singleton);
    parent.registerValue("currency", { code: "EUR" });
    const one = parent.createChild();
    const other = parent.createChild();

    expect(one.resolve("order")).toBe(other.resolve("order"));
    expect(one.resolve(Menu)).toBe(other.resolve(Menu));
    expect(one.resolve("currency")).toBe(parent.resolve("currency"));
  });

  it("is built with the dependencies of its own container, not a child's", () => {
    const parent = new Container();
    parent.registerClass(Till, singleton).registerClass(Barista, { ...singleton, deps: [Till] });
    const child = parent.createChild().registerClass(Till, singleton);

    const barista = child.resolve(Barista);

    expect(barista.till).toBe(parent.resolve(Till));
    expect(barista.till).not.toBe(child.resolve(Till));
    expect(parent.resolve(Barista)).toBe(barista);
  });

  it("cannot depend on a registration only a child has", () => {
    const parent = new Container();
    parent.registerFactory("receipt", (within) => within.resolve("drink"), singleton);
    const child = parent.createChild().registerValue("drink", "Latte");

    expect(() => child.resolve("receipt")).toThrow(UnregisteredDependencyError);
  });

  it("can be wrapped by a child registration under the same identifier", () => {
    const parent = new Container();
    parent.registerValue("price", 3);
    parent.registerFactory("total", (within) => within.resolve<number>("price") * 2, singleton);
    const child = parent.createChild();
    child.registerFactory("price", (within) => within.resolve<number>("total") + 1);

    expect(child.resolve("price")).toBe(7);
  });

  it("still finds a cycle that goes through a child", () => {
    const parent = new Container();
    parent.registerFactory("a", (within) => within.resolve("b"));
    parent.registerFactory("b", (within) => within.resolve("a"), singleton);

    expect(() => parent.createChild().resolve("a")).toThrow(/Circular dependency detected/);
  });

  it("is disposed by its own container only", async () => {
    const parent = new Container().registerClass(Till, singleton) as Container;
    const child = parent.createChild();
    const till = child.resolve(Till);

    await child.dispose();
    expect(till.disposals).toBe(0);
    expect(parent.resolve(Till)).toBe(till);

    await parent.dispose();
    expect(till.disposals).toBe(1);
  });

  it("is disposed once when the parent disposes children that used it", async () => {
    const parent = new Container().registerClass(Till, singleton) as Container;
    const till = parent.createChild().resolve(Till);
    parent.createChild().resolve(Till);

    await parent.dispose();

    expect(till.disposals).toBe(1);
  });

  it("leaves a child's own singletons, and the other scopes, with the resolving container", () => {
    const parent = new Container();
    parent.registerClass(Till, { scope: Scope.SCENARIO });
    const one = parent.createChild();
    const other = parent.createChild();

    expect(one.resolve(Till)).toBe(one.resolve(Till));
    expect(one.resolve(Till)).not.toBe(other.resolve(Till));

    one.registerClass(Barista, { ...singleton, deps: [Till] });
    expect(one.resolve(Barista).till).toBe(one.resolve(Till));
    expect(other.isRegistered(Barista)).toBe(false);
  });
});
