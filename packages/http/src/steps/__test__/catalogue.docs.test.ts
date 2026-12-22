import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createTreeEnvironment,
  defineSuite,
  getRegistry,
  readNode,
  resetRegistry,
  type HookRegistration,
  type NodeMeta,
  type StepRegistration,
} from "@autometa/suite-tree";
import { beforeEach, describe, expect, it } from "vitest";
import { httpClient } from "../../runner";
import { httpOutcomeSteps, httpSteps } from "../index";

/**
 * The reference page "HTTP step declarations and built-in steps" lists every step text of `httpSteps` and
 * `httpOutcomeSteps`. This spec reads the page and compares its lists with the steps the two packs register, so a step
 * added, renamed or removed in code fails here until the page says the same.
 */
const page = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../documentation/website/docs/reference/api/http-steps.md"),
  "utf8"
).replace(/\r\n/g, "\n");

const VERBS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

/** Every step the packs register on a node that uses them, as `Keyword expression`. */
function registeredSteps(): string[] {
  const root = defineSuite({
    fixtures() {
      return { http: httpClient({ baseUrl: "https://cafe.test" }) };
    },
  });
  const node = root.group("steps", { use: [httpSteps, httpOutcomeSteps] });
  const meta = readNode(node) as NodeMeta;
  const chain = chainOf(meta);
  const paths = new Set(chain.map((entry) => entry.path));
  const registrations = getRegistry().registrations.filter((entry) => paths.has(entry.node));
  const env = createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain,
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as { steps: readonly { expression: string; keyword: string }[] };
  return env.steps.map((step) => `${step.keyword} ${step.expression}`);
}

/** The rows of the section's table whose first cell is a step text in code: `Given the base url is {string}`. */
function documentedSteps(heading: string): string[] {
  const start = page.indexOf(`\n## ${heading}\n`);
  if (start === -1) throw new Error(`the page has no section "## ${heading}"`);
  const rest = page.slice(start + 1);
  const next = rest.indexOf("\n## ", 1);
  const section = next === -1 ? rest : rest.slice(0, next);
  const steps: string[] = [];
  for (const line of section.split("\n")) {
    const cell = /^\|\s*`((?:Given|When|Then) (?:[^`|\\]|\\\|)+)`\s*\|/.exec(line)?.[1];
    if (cell === undefined) continue;
    const text = cell.replace(/\\\|/g, "|");
    const verbs = /^When I ((?:[A-Z]+\|)+[A-Z]+) \{word\}$/.exec(text)?.[1];
    const setupVerbs = /^Given ((?:[A-Z]+\|)+[A-Z]+) \{word\} succeeded$/.exec(text)?.[1];
    if (verbs !== undefined) {
      steps.push(...verbs.split("|").map((verb) => `When I ${verb} {word}`));
    } else if (setupVerbs !== undefined) {
      steps.push(...setupVerbs.split("|").map((verb) => `Given ${verb} {word} succeeded`));
    } else {
      steps.push(text);
    }
  }
  return steps;
}

beforeEach(() => {
  resetRegistry();
});

describe("the reference page's list of built-in steps", () => {
  const registered = registeredSteps();

  it("covers the seven verbs the technical steps know", () => {
    expect(documentedSteps("The technical steps")).toEqual(expect.arrayContaining(VERBS.map((verb) => `When I ${verb} {word}`)));
  });

  it("lists exactly the steps of `httpSteps`", () => {
    const outcomes = registered.filter((step) => step.includes("request succeeded") || step.includes("request failed"));
    const technical = registered.filter((step) => !outcomes.includes(step));
    expect([...documentedSteps("The technical steps")].sort()).toEqual([...technical].sort());
  });

  it("lists exactly the steps of `httpOutcomeSteps`", () => {
    const outcomes = registered.filter((step) => step.includes("request succeeded") || step.includes("request failed"));
    expect(outcomes).toHaveLength(6);
    expect([...documentedSteps("The outcome steps")].sort()).toEqual([...outcomes].sort());
  });

  it("repeats no step text", () => {
    expect(new Set(registered).size).toBe(registered.length);
  });
});
