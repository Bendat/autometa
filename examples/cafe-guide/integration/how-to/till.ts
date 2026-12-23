// #region shared
import assert from "node:assert/strict";
import { createContainer, createToken, Scope } from "@autometa/autometa";

const Cashier = createToken<string>("cashier");

class Till {
  closed = false;
  constructor(readonly cashier: string) {}
  dispose(): void {
    this.closed = true;
  }
}

// The café has one till. Each visit has a child container of its own.
const cafe = createContainer();
cafe.registerValue(Cashier, "Sam");
cafe.registerClass(Till, { scope: Scope.SINGLETON, deps: [Cashier] });

const visit = cafe.createChild();
visit.registerValue(Cashier, "Maya");

// The till is registered on the café, so the café builds it and every visit shares it.
assert.equal(visit.resolve(Till), cafe.resolve(Till));
// The café sees only its own registrations: the visit's cashier does not reach the till.
assert.equal(visit.resolve(Till).cashier, "Sam");

// Disposing a visit leaves the café's till open.
await visit.dispose();
assert.equal(cafe.resolve(Till).closed, false);
// #endregion

// #region own
// This visit registers the till too, so it has its own, built from what the visit can see.
const counter = cafe.createChild();
counter.registerValue(Cashier, "Maya");
counter.registerClass(Till, { scope: Scope.SINGLETON, deps: [Cashier] });

const ownTill = counter.resolve(Till);
assert.notEqual(ownTill, cafe.resolve(Till));
assert.equal(ownTill.cashier, "Maya");

// Each container disposes the singletons it registers.
const sharedTill = cafe.resolve(Till);
await counter.dispose();
assert.equal(ownTill.closed, true);
assert.equal(sharedTill.closed, false);

await cafe.dispose();
assert.equal(sharedTill.closed, true);
// #endregion
