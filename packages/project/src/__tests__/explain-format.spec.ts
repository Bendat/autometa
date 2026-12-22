import { describe, expect, it } from "vitest";
import { explain, formatExplanation } from "../pure/explain";

const root = { id: "root", kind: "root", name: "root", visible: { steps: ["a", "b"] } };
const module = { id: "orders", kind: "module", name: "orders", dir: "modules/orders", visible: { steps: ["b"] } };

const step = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  keyword: "Given",
  node: "root",
  expression: { kind: "cucumber", source: id },
  source: {},
  ...extra,
});

const feature = (uri: string, node: string, nodeOrigin: string) => ({ uri, name: uri, node, nodeOrigin, selected: true });

const model = (scoping: string) =>
  ({
    scoping,
    nodes: [root, module],
    features: [
      feature("by-path.feature", "orders", "path"),
      feature("hoisted.feature", "orders", "hoisted-directory"),
      feature("tagged.feature", "orders", "scope-tag"),
      feature("loose.feature", "root", "root"),
      feature("lost.feature", "nowhere", "path"),
    ],
    steps: {
      a: step("a", { pack: "till", source: { file: "till.steps.ts" } }),
      b: step("b", { node: "orders", expression: { kind: "regexp", source: "^b$", flags: "i" }, source: { file: "b.ts", line: 3 } }),
    },
    diagnostics: [{ uri: "tagged.feature", code: "AM2108", severity: "warning", message: "two folders claim it" }],
  }) as never;

describe("explaining where a feature runs", () => {
  it.each([
    ["by-path.feature", 'Its file is in "modules/orders", the folder of module "orders".'],
    ["hoisted.feature", 'the folder it is in names module "orders"'],
    ["tagged.feature", 'Its @scope tag names module "orders".'],
    ["loose.feature", "it runs on the root."],
  ])("says why for %s", (uri, reason) => {
    expect(explain(model("scoped"), uri)?.reason).toContain(reason);
  });

  it("has no answer for a feature or a node the model lacks", () => {
    expect(explain(model("scoped"), "missing.feature")).toBeUndefined();
    expect(explain(model("scoped"), "lost.feature")).toBeUndefined();
  });

  it("lists what a module sees, what it does not, and the findings about the feature", () => {
    const explanation = explain(model("scoped"), "tagged.feature");

    expect(explanation && formatExplanation(explanation)).toBe(
      [
        'tagged.feature runs on module "orders".',
        '  Its @scope tag names module "orders".',
        "  Step scoping is on: it sees steps from its own node and the nodes above it.",
        "",
        "Steps it sees, in the order they are tried (1):",
        "  Given /^b$/i  [orders]  (b.ts:3)",
        "",
        "Steps it does not see (1):",
        '  Given "a"  [root, pack till]  (till.steps.ts)',
        '    Defined on the root, which a feature on "orders" does not see.',
        "",
        "AM2108 warning: two folders claim it",
      ].join("\n")
    );
  });

  it("names the root, and says so when scoping is off", () => {
    const explanation = explain(model("global"), "loose.feature");

    expect(explanation && formatExplanation(explanation)).toContain("loose.feature runs on the root.");
    expect(explanation && formatExplanation(explanation)).toContain("Step scoping is off (global)");
  });
});
