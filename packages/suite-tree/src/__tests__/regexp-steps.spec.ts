/* eslint-disable @typescript-eslint/no-explicit-any */
import { createStepArgumentMatcher } from "@autometa/executor/internal";
import { beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineParameterType, defineStepPack, defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import { createTreeEnvironment } from "../executor";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";
import { runFeature } from "./run-feature";

/* D-100 1.2: a step's text may be a RegExp. Its groups arrive as strings, world last; no parameter type converts them. */

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

/** The steps and their definitions, built the way a feature's run builds them (one feature on one node). */
const build = (node: unknown) => {
  const meta = readNode(node) as NodeMeta;
  const registrations = getRegistry().registrations;
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as any;
};

/** The arguments a run gives the step's handler for `text`, as the executor's own matcher converts them. */
const argumentsFor = (built: any, index: number, text: string): unknown[] => {
  const plan = built.environment.getPlan();
  const definition = Array.from(plan.stepsById.values())[index] as { expression: any };
  return createStepArgumentMatcher(definition.expression, plan.parameterRegistry)(text, {});
};

const refusal = (run: () => unknown): SuiteTreeError => {
  try {
    run();
  } catch (error) {
    return error as SuiteTreeError;
  }
  throw new Error("expected the declaration to be refused");
};

beforeEach(() => {
  resetRegistry();
});

describe("a RegExp step", () => {
  it("receives its capture groups as strings, then the world, with `this` the world", async () => {
    const root = defineSuite({});
    let seen: unknown[] = [];
    let self: unknown;
    root.Given(/^a (\w+) cup of (\d+)$/, function (this: unknown, ...received: unknown[]) {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      self = this;
      seen = received;
    });
    const built = build(root);
    const args = argumentsFor(built, 0, "a small cup of 2");
    await built.steps[0].handler({}, ...args);
    expect(seen.slice(0, 2)).toEqual(["small", "2"]);
    expect(self).toBe(seen[2]);
  });

  it("gives an optional group that did not take part as undefined", async () => {
    const root = defineSuite({});
    let seen: unknown[] = [];
    root.Given(/^a (\w+)(?: (large))?$/, (...received: unknown[]) => {
      seen = received;
    });
    const built = build(root);
    await built.steps[0].handler({}, ...argumentsFor(built, 0, "a small"));
    expect(seen.slice(0, 2)).toEqual(["small", undefined]);
  });

  it("gives a group whose text looks like {int}, or matches a parameter type, as the text", () => {
    const count = defineParameterType({ name: "count", regexp: /\d+/, transformer: (text) => Number(text) * 100 });
    const root = defineSuite({ parameterTypes: [count] });
    root.Given(/^(\d+) cups$/, () => undefined);
    root.Given(/^(-?\d+) cups$/, () => undefined);
    const built = build(root);
    expect(argumentsFor(built, 0, "3 cups")).toEqual(["3"]);
    expect(argumentsFor(built, 1, "-3 cups")).toEqual(["-3"]);
  });

  it("refuses the g flag and the y flag at registration, with AM2502 and the step as written", () => {
    const root = defineSuite({});
    const global = refusal(() => root.Given(/^a$/g, () => undefined));
    expect(global).toBeInstanceOf(SuiteTreeError);
    expect(global.code).toBe("AM2502");
    expect(global.message).toContain('Given(/^a$/g)');
    expect(global.message).toContain('"g" flag');
    const sticky = refusal(() => root.When(/^a$/y, () => undefined));
    expect(sticky.code).toBe("AM2502");
    expect(sticky.message).toContain('"y" flag');
    expect(getRegistry().registrations).toHaveLength(0);
  });

  it("keeps the other flags: an i flag matches any case", async () => {
    const root = defineSuite({});
    root.Given(/^ORDER (\d+)$/i, () => undefined);
    expect(argumentsFor(build(root), 0, "order 5")).toEqual(["5"]);
  });

  it("takes the step options between the pattern and the handler, as an expression does", () => {
    const root = defineSuite({});
    root.Given(/^a slow cup$/, { timeout: 5000 }, () => undefined);
    const built = build(root);
    expect(built.steps[0]).toMatchObject({ options: { timeout: 5000 } });
  });

  it("refuses a step option that is not one of the step options", () => {
    const root = defineSuite({});
    expect(refusal(() => root.Given(/^a$/, { tags: "@x" } as any, () => undefined)).code).toBe("AM2502");
  });

  it("a RegExp step in a step pack is attached to every node that uses the pack", () => {
    const seen: string[] = [];
    const pack = defineStepPack("greetings", {}, ({ Given }) => {
      Given(/^hello (\w+)$/, (...received: unknown[]) => {
        seen.push(String(received[0]));
      });
    });
    const root = defineSuite({ use: [pack] });
    const built = build(root);
    expect(argumentsFor(built, 0, "hello Ada")).toEqual(["Ada"]);
    expect(built.steps).toHaveLength(1);
    void seen;
  });
});

describe("a RegExp step and parameter types that share its group's pattern (Codex P2)", () => {
  /** Two types with one pattern: Cucumber's own RegExp matching throws for a group that matches it. */
  const sharedTypes = () => [
    defineParameterType({ name: "code", regexp: /[A-Z]+/, transformer: (text: string) => `code:${text}` }),
    defineParameterType({ name: "label", regexp: /[A-Z]+/, transformer: (text: string) => `label:${text}` }),
  ];

  it("runs the step, and its group reaches the handler as the text", async () => {
    const root = defineSuite({ parameterTypes: sharedTypes() });
    let seen: unknown[] = [];
    root.Given(/^item ([A-Z]+)$/, (...received: unknown[]) => {
      seen = received;
    });
    expect(await runFeature(root, "Feature: F\n  Scenario: s\n    Given item ABC\n")).toEqual([]);
    expect(seen[0]).toBe("ABC");
  });

  it("gives an optional group that did not take part to the handler as undefined", async () => {
    const root = defineSuite({ parameterTypes: sharedTypes() });
    let seen: unknown[] = [];
    root.Given(/^item(?: ([A-Z]+))?$/, (...received: unknown[]) => {
      seen = received;
    });
    expect(await runFeature(root, "Feature: F\n  Scenario: s\n    Given item\n")).toEqual([]);
    expect(seen[0]).toBeUndefined();
  });
});
