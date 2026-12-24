import { EnsureError } from "@autometa/assertions";
import { runInStepScope } from "@autometa/executor";
import { beforeEach, describe, expect, it } from "vitest";

import { defineMatcher, defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import { createTreeEnvironment } from "../executor";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A node's matcher names its subject in the failure's first line, as far as the chain or the matcher knows one (D-212). */

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

const headline = async (body: (world: Record<string, any>) => unknown): Promise<string> => {
  resetRegistry();
  const toBeEven = defineMatcher({ check: (n: number) => ({ pass: n % 2 === 0 }) });
  const toBeDone = defineMatcher({ subject: "the repair job", check: (job: string) => ({ pass: job === "done" }) });
  const root = defineSuite({ assertions: { matchers: { toBeEven, toBeDone } } });
  root.Given("a check", body as never);
  const meta = readNode(root) as NodeMeta;
  const registrations = getRegistry().registrations;
  const built = createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as unknown as { steps: { handler: (world: unknown) => unknown }[] };
  try {
    await runInStepScope(async () => built.steps[0]?.handler({}));
  } catch (error) {
    expect(error).toBeInstanceOf(EnsureError);
    return (error as EnsureError).message.split("\n")[0] as string;
  }
  throw new Error("expected a failure");
};

beforeEach(() => resetRegistry());

describe("the headline of a node matcher's failure", () => {
  it.each<[string, (world: Record<string, any>) => unknown, string]>([
    ["a label", ({ ensure }) => ensure(3, { label: "cups" }).toBeEven(), "ensure(cups).toBeEven()"],
    ["a name given with `as`", ({ ensure }) => ensure(3).as("the second count").toBeEven(), "ensure(the second count).toBeEven()"],
    ["the matcher's subject", ({ ensure }) => ensure("open").toBeDone(), "ensure(the repair job).toBeDone()"],
    ["the chain's name over the matcher's", ({ ensure }) => ensure("open").as("job 2").toBeDone(), "ensure(job 2).toBeDone()"],
    ["a negated chain", ({ ensure }) => ensure(4).as("cups").not.toBeEven(), "ensure(cups).not.toBeEven()"],
    ["a label of several lines", ({ ensure }) => ensure(3, { label: "the\ncups" }).toBeEven(), "ensure(the cups).toBeEven()"],
    ["no name at all", ({ ensure }) => ensure(3).toBeEven(), "expect(received).toBeEven()"],
    // `ensure(received)...` is how a built-in's own failure starts, which hides no argument: never say it for a node's matcher.
    ["a name that reads as a built-in's call", ({ ensure }) => ensure(3, { label: "received" }).toBeEven(), "expect(received).toBeEven()"],
  ])("with %s", async (_name, body, expected) => {
    expect(await headline(body)).toBe(expected);
  });
});
