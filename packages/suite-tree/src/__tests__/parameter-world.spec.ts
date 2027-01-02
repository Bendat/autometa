/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it } from "vitest";

import { defineParameterType, defineSuite, resetRegistry, slot } from "../index";
import { runFeature } from "./run-feature";

/* A parameter type's transformer that declares one more parameter than its regexp has capture groups gets the world, last. */

const feature = (...steps: string[]) => `Feature: F\n  Scenario: S\n${steps.map((step) => `    ${step}`).join("\n")}\n`;

beforeEach(() => {
  resetRegistry();
});

describe("a transformer that declares the world", () => {
  it("reads the scenario's state to resolve a nickname", async () => {
    const order = defineParameterType({
      name: "order",
      regexp: /the \w+ order/,
      transformer: (nickname, world) => world.state.orders.get(nickname),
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

  it("gets the world after every capture group", async () => {
    let received: unknown[] = [];
    const span = defineParameterType({
      name: "span",
      regexp: /(\d+)h(\d+)/,
      transformer: (hours, minutes, world) => {
        received = [hours, minutes, typeof world.state, typeof world.log];
        return Number(hours) * 60 + Number(minutes);
      },
    });
    const root = defineSuite({ parameterTypes: [span] });
    let seen: unknown;
    root.Given("it takes {span}", (value) => {
      seen = value;
    });

    expect(await runFeature(root, feature("Given it takes 1h30"))).toEqual([]);
    expect(received).toEqual(["1", "30", "object", "function"]);
    expect(seen).toBe(90);
  });

  it("keeps the world in its place when an optional group did not take part", async () => {
    let received: unknown[] = [];
    const size = defineParameterType({
      name: "size",
      regexp: /(small|large)(?: (iced))?/,
      transformer: (volume, iced, world) => {
        received = [volume, iced, typeof world?.state];
        return volume;
      },
    });
    const root = defineSuite({ parameterTypes: [size] });
    root.Given("a {size} coffee", () => undefined);

    expect(await runFeature(root, feature("Given a small coffee"))).toEqual([]);
    expect(received).toEqual(["small", undefined, "object"]);
  });

  it("awaits an asynchronous transformer that reads the world", async () => {
    const shout = defineParameterType({
      name: "shout",
      regexp: /\w+/,
      transformer: async (text, world) => {
        await Promise.resolve();
        return `${text}:${world.step.text}`;
      },
    });
    const root = defineSuite({ parameterTypes: [shout] });
    let seen: unknown;
    root.Given("say {shout}", (value) => {
      seen = value;
    });

    expect(await runFeature(root, feature("Given say hi"))).toEqual([]);
    expect(seen).toBe("hi:say hi");
  });

  it("fails the step at the step, with the parameter type's name", async () => {
    const order = defineParameterType({
      name: "order",
      regexp: /\w+/,
      transformer: (nickname, world): number => {
        throw new Error(`no order called ${nickname} in ${world.scenario.name}`);
      },
    });
    const root = defineSuite({ parameterTypes: [order] });
    let ran = false;
    root.Given("I open {order}", () => {
      ran = true;
    });

    const failures = await runFeature(root, feature("Given I open latte"));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("parameter type {order}: no order called latte in S");
    expect(ran).toBe(false);
  });

  it("is given the world of a table cell too", async () => {
    const order = defineParameterType({
      name: "order",
      regexp: /\w+/,
      transformer: (nickname, world) => `${nickname}@${world.scenario.name}`,
    });
    const root = defineSuite({ parameterTypes: [order] });
    let seen: unknown;
    root.Given("these orders", { table: root.tableOf({ name: "order" }) }, (world) => {
      seen = world.table.hashes();
    });

    expect(await runFeature(root, `${feature("Given these orders")}      | name  |\n      | latte |\n`)).toEqual([]);
    expect(seen).toEqual([{ name: "latte@S" }]);
  });
});

describe("a transformer of the step text only", () => {
  it("is called with the text and nothing else", async () => {
    let received: unknown[] = [];
    const single = defineParameterType({
      name: "single",
      regexp: /\d+/,
      transformer(text) {
        // eslint-disable-next-line prefer-rest-params
        received = Array.from(arguments);
        return Number(text);
      },
    });
    const root = defineSuite({ parameterTypes: [single] });
    root.Given("{single} cups", () => undefined);

    expect(await runFeature(root, feature("Given 2 cups"))).toEqual([]);
    expect(received).toEqual(["2"]);
  });

  it("names the parameter type when it throws", async () => {
    const size = defineParameterType({
      name: "size",
      regexp: /\w+/,
      transformer: (text): string => {
        throw new Error(`no ${text} size`);
      },
    });
    const root = defineSuite({ parameterTypes: [size] });
    root.Given("a {size} coffee", () => undefined);

    const failures = await runFeature(root, feature("Given a huge coffee"));
    expect(failures).toEqual(["S: parameter type {size}: no huge size"]);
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
