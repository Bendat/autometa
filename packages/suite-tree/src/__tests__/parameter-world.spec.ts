/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it } from "vitest";

import { defineParameterType, defineSuite, resetRegistry, slot } from "../index";
import { runFeature } from "./run-feature";

/* A parameter type's `resolve` is given what the transformer returned and the step's world, once the step is running. */

const feature = (...steps: string[]) => `Feature: F\n  Scenario: S\n${steps.map((step) => `    ${step}`).join("\n")}\n`;

beforeEach(() => {
  resetRegistry();
});

describe("a parameter type with resolve", () => {
  it("resolves a nickname from the scenario's state", async () => {
    const order = defineParameterType({
      name: "order",
      regexp: /the \w+ order/,
      transformer: (nickname) => nickname,
      resolve: (nickname, world) => world.state.orders.get(nickname),
    });
    const root = defineSuite({ state: { orders: slot<Map<string, number>>() }, parameterTypes: [order] });
    let seen: unknown;
    root.Given("I place the first order", (world) => {
      world.state.orders = new Map([["the first order", 41]]);
    });
    root.Then("I open {order}", (value) => {
      seen = value;
    });

    expect(await runFeature(root, feature("Given I place the first order", "Then I open the first order"))).toEqual([]);
    expect(seen).toBe(41);
  });

  it("gives the transformer the capture groups only, and resolve its value and the world", async () => {
    let transformed: unknown[] = [];
    let resolved: unknown[] = [];
    const span = defineParameterType({
      name: "span",
      regexp: /(\d+)h(\d+)/,
      transformer(...groups) {
        transformed = groups;
        return Number(groups[0]) * 60 + Number(groups[1]);
      },
      resolve: (...received: [number, any]) => {
        resolved = [received.length, received[0], typeof received[1].state, typeof received[1].log];
        return received[0] + 1;
      },
    });
    const root = defineSuite({ parameterTypes: [span] });
    let seen: unknown;
    root.Given("it takes {span}", (value) => {
      seen = value;
    });

    expect(await runFeature(root, feature("Given it takes 1h30"))).toEqual([]);
    expect(transformed).toEqual(["1", "30"]);
    expect(resolved).toEqual([2, 90, "object", "function"]);
    expect(seen).toBe(91);
  });

  it("awaits an asynchronous transformer, then an asynchronous resolve", async () => {
    const shout = defineParameterType({
      name: "shout",
      regexp: /\w+/,
      transformer: async (text) => text.toUpperCase(),
      resolve: async (value, world) => {
        await Promise.resolve();
        return `${value}:${world.step.text}`;
      },
    });
    const root = defineSuite({ parameterTypes: [shout] });
    let seen: unknown;
    root.Given("say {shout}", (value) => {
      seen = value;
    });

    expect(await runFeature(root, feature("Given say hi"))).toEqual([]);
    expect(seen).toBe("HI:say hi");
  });

  it("runs resolve after the BeforeStep hooks and the transformer, before the handler", async () => {
    const calls: string[] = [];
    const guest = defineParameterType({
      name: "guest",
      regexp: /[A-Z]\w+/,
      transformer: (name) => {
        calls.push("transformer");
        return name;
      },
      resolve: (name) => {
        calls.push("resolve");
        return name;
      },
    });
    const root = defineSuite({ parameterTypes: [guest] });
    root.BeforeStep(() => {
      calls.push("BeforeStep");
    });
    root.Given("I greet {guest}", () => {
      calls.push("step");
    });

    expect(await runFeature(root, feature("Given I greet Johnny", "Given I greet Nia"))).toEqual([]);
    expect(calls).toEqual(["BeforeStep", "transformer", "resolve", "step", "BeforeStep", "transformer", "resolve", "step"]);
  });

  it("reads an asynchronous fixture, as a handler does", async () => {
    const member = defineParameterType({
      name: "member",
      regexp: /[A-Z]\w+/,
      transformer: (name) => name,
      resolve: (name, { app }) => app.members.get(name),
    });
    const root = defineSuite({
      fixtures: () => ({ members: async () => new Map([["Johnny", 7]]) }),
      parameterTypes: [member],
    } as never) as any;
    let seen: unknown;
    root.Given("I greet {member}", (value: unknown) => {
      seen = value;
    });

    expect(await runFeature(root, feature("Given I greet Johnny"))).toEqual([]);
    expect(seen).toBe(7);
  });

  it("fails the step at the step, with the parameter type's name, when resolve throws or rejects", async () => {
    const order = defineParameterType({
      name: "order",
      regexp: /\w+/,
      transformer: (nickname) => nickname,
      resolve: (nickname, world): number => {
        throw new Error(`no order called ${nickname} in ${world.scenario.name}`);
      },
    });
    const drink = defineParameterType({
      name: "drink",
      regexp: /\w+/,
      transformer: (text) => text,
      resolve: async (text): Promise<string> => {
        throw new Error(`no ${text} left`);
      },
    });
    const root = defineSuite({ parameterTypes: [order, drink] });
    let ran = false;
    root.Given("I open {order}", () => {
      ran = true;
    });
    root.Given("I pour {drink}", () => {
      ran = true;
    });

    expect(await runFeature(root, feature("Given I open latte"))).toEqual(["S: parameter type {order}: no order called latte in S"]);
    expect(await runFeature(root, feature("Given I pour mocha"))).toEqual(["S: parameter type {drink}: no mocha left"]);
    expect(ran).toBe(false);
  });

  it("resolves a table cell, whether or not resolve is asynchronous", async () => {
    const order = defineParameterType({
      name: "order",
      regexp: /\w+/,
      transformer: (nickname) => nickname.toUpperCase(),
      resolve: (nickname, world) => `${nickname}@${world.scenario.name}`,
    });
    const guest = defineParameterType({
      name: "guest",
      regexp: /[A-Z]\w+/,
      transformer: async (name) => name,
      resolve: async (name, world) => `${name}@${world.scenario.name}`,
    });
    const root = defineSuite({ parameterTypes: [order, guest] });
    let seen: unknown;
    root.Given("these orders", { table: root.tableOf({ name: "order", by: "guest" }) }, (world) => {
      seen = world.table.hashes();
    });

    expect(await runFeature(root, `${feature("Given these orders")}      | name  | by     |\n      | latte | Johnny |\n`)).toEqual([]);
    expect(seen).toEqual([{ name: "LATTE@S", by: "Johnny@S" }]);
  });

  it("refuses a resolve that is not a function", () => {
    expect(() => defineParameterType({ name: "order", regexp: /\w+/, transformer: (text) => text, resolve: "orders" as never })).toThrow(
      'defineParameterType("order"): resolve must be a function.'
    );
  });
});

describe("a parameter type without resolve", () => {
  it("calls the transformer with the text alone, so parseInt reads no radix from the world", async () => {
    const cups = defineParameterType({ name: "cups", regexp: /\d+/, transformer: parseInt as (text: string) => number });
    let received = 0;
    const single = defineParameterType({
      name: "single",
      regexp: /\d+/,
      transformer: (text: string, ...rest: string[]) => {
        received = 1 + rest.length;
        return Number(text);
      },
    });
    const root = defineSuite({ parameterTypes: [cups, single] });
    let seen: unknown[] = [];
    root.Given("{cups} cups and {single} spoons", (first, second) => {
      seen = [first, second];
    });

    expect(await runFeature(root, feature("Given 12 cups and 2 spoons"))).toEqual([]);
    expect(seen).toEqual([12, 2]);
    expect(received).toBe(1);
  });

  it("names the parameter type when the transformer throws", async () => {
    const size = defineParameterType({
      name: "size",
      regexp: /\w+/,
      transformer: (text): string => {
        throw new Error(`no ${text} size`);
      },
    });
    const root = defineSuite({ parameterTypes: [size] });
    root.Given("a {size} coffee", () => undefined);

    expect(await runFeature(root, feature("Given a huge coffee"))).toEqual(["S: parameter type {size}: no huge size"]);
  });

  it("gives the handler the value of an asynchronous transformer, as its type says", async () => {
    const count = defineParameterType({ name: "count", regexp: /\d+/, transformer: async (text) => Number(text) });
    const root = defineSuite({ parameterTypes: [count] });
    let seen: unknown;
    root.Given("{count} cups", (value) => {
      seen = value;
    });

    expect(await runFeature(root, feature("Given 2 cups"))).toEqual([]);
    expect(seen).toBe(2);
  });
});

const later = (milliseconds: number) => new Promise<void>((done) => setTimeout(done, milliseconds));

describe("a conversion that settles after its step ended", () => {
  /** A type whose resolve must not be called: it records each call. */
  const spy = (calls: string[]) =>
    defineParameterType({
      name: "late",
      regexp: /late/,
      transformer: (text) => text,
      resolve: (text) => {
        calls.push(text);
        return text;
      },
    });

  it("calls no later resolve when a transformer settles after the step timeout", async () => {
    const calls: string[] = [];
    const slow = defineParameterType({ name: "slow", regexp: /slow/, transformer: async (text) => (await later(60), text) });
    const root = defineSuite({ parameterTypes: [slow, spy(calls)] });
    let ran = false;
    root.Given("{slow} then {late}", { timeout: 20 }, () => {
      ran = true;
    });

    const failures = await runFeature(root, feature("Given slow then late"));
    await later(100);

    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/timed out/iu);
    expect(calls).toEqual([]);
    expect(ran).toBe(false);
  });

  it("calls no resolve for the transformer's own type when it settles after the step timeout", async () => {
    const calls: string[] = [];
    const slow = defineParameterType({
      name: "slow",
      regexp: /slow/,
      transformer: async (text) => (await later(60), text),
      resolve: (text) => {
        calls.push(text);
        return text;
      },
    });
    const root = defineSuite({ parameterTypes: [slow] });
    root.Given("{slow}", { timeout: 20 }, () => undefined);

    const failures = await runFeature(root, feature("Given slow"));
    await later(100);

    expect(failures[0]).toMatch(/timed out/iu);
    expect(calls).toEqual([]);
  });

  it("calls no later resolve when an earlier resolve settles after the step timeout, also while the next scenario runs", async () => {
    const calls: string[] = [];
    let first = true;
    const slow = defineParameterType({
      name: "slow",
      regexp: /slow/,
      transformer: (text) => text,
      resolve: async (text) => {
        if (first) {
          first = false;
          await later(60);
        }
        return text;
      },
    });
    const root = defineSuite({ parameterTypes: [slow, spy(calls)] });
    root.Given("{slow} then {late}", { timeout: 20 }, () => undefined);
    root.Then("a while passes", async () => {
      await later(100);
    });

    const failures = await runFeature(
      root,
      "Feature: F\n  Scenario: First\n    Given slow then late\n  Scenario: Second\n    Then a while passes\n"
    );

    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/First: .*timed out/isu);
    expect(calls).toEqual([]);
  });

  it("calls no resolve for a table cell whose transformer settles after the step timeout", async () => {
    const calls: string[] = [];
    const slow = defineParameterType({
      name: "slow",
      regexp: /\w+/,
      transformer: async (text) => (await later(60), text),
      resolve: (text) => {
        calls.push(text);
        return text;
      },
    });
    const root = defineSuite({ parameterTypes: [slow] });
    root.Given("these orders", { timeout: 20, table: root.tableOf({ name: "slow" }) }, () => undefined);

    const failures = await runFeature(root, `${feature("Given these orders")}      | name  |\n      | latte |\n`);
    await later(100);

    expect(failures[0]).toMatch(/timed out/iu);
    expect(calls).toEqual([]);
  });
});

describe("the fixtures a table column's resolve reads", () => {
  const member = defineParameterType({
    name: "member",
    regexp: /[A-Z]\w+/,
    transformer: (text: string) => text,
    resolve: (text: string, world: any) => world.app.members.get(text),
  });

  it.each([
    ["a declared column", (root: any) => root.tableOf({ who: "member" })],
    ["extra columns", (root: any) => root.tableOf({}, { extraColumns: "member" })],
  ])("are ready for %s, as for an expression argument", async (_what, spec) => {
    const root = defineSuite({
      fixtures: () => ({ members: async () => new Map([["Johnny", 7]]) }),
      parameterTypes: [member],
    } as never) as any;
    let seen: unknown;
    root.Given("these members", { table: spec(root) }, (world: any) => {
      seen = world.table.hashes();
    });

    expect(await runFeature(root, `${feature("Given these members")}      | who    |\n      | Johnny |\n`)).toEqual([]);
    expect(seen).toEqual([{ who: 7 }]);
  });
});
