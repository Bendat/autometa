import { describe, expect, it } from "vitest";

import {
  deriveScenarioId,
  deriveStepId,
  explain,
  formatExplanation,
  resolveProject,
  shortHash,
  type ProjectInput,
  type StepInput,
} from "../pure";

const step = (source: string, file?: string, keyword: StepInput["keyword"] = "Given"): StepInput => ({
  keyword,
  expression: { kind: "cucumber", source },
  ...(file ? { source: { file, line: 3 } } : {}),
});

const input: ProjectInput = {
  root: "/work/project",
  config: {
    roots: { features: ["features", "src"] },
    modules: {
      stepScoping: "scoped",
      groups: {
        "back-office": { root: "src/groups/back-office", modules: ["refunds"] },
        shop: { root: "src/groups/shop", modules: ["cart"] },
      },
    },
  },
  configFile: { path: "autometa.config.ts", hash: "abc" },
  features: [
    {
      uri: "src/groups/back-office/refunds/refund.feature",
      name: "Refund",
      tags: ["@api"],
      scenarios: [
        { id: "s1", name: "Fast refund", line: 4, kind: "scenario", tags: ["@smoke"] },
        { id: "s2", name: "Slow refund", line: 9, kind: "outline", rule: "Slow ones", ruleTags: ["@slow"], examples: 3 },
      ],
    },
    {
      uri: "src/groups/shop/cart/cart.feature",
      name: "Cart",
      scenarios: [{ id: "s1", name: "Add", line: 3, kind: "scenario", tags: ["@smoke"] }],
    },
    { uri: "features/health.feature", name: "Health", scenarios: [{ id: "s1", name: "Up", line: 2, kind: "scenario" }] },
    { uri: "features/tagged.feature", name: "Tagged", tags: ["@scope(shop)"], scenarios: [] },
  ],
  steps: [
    step("the service is up", "src/steps/root.ts"),
    step("an admin signs in", "src/groups/back-office/admin.ts"),
    step("a refund is requested", "src/groups/back-office/refunds/refund.ts", "When"),
    step("the shopper pays", "src/groups/shop/shop.ts"),
    step("the service is up", "src/groups/back-office/refunds/again.ts"),
  ],
};

const model = resolveProject(input);
const featureOf = (uri: string) => model.features.find((feature) => feature.uri === uri);

describe("resolveProject", () => {
  it("lists nodes with the parent first and records folders", () => {
    expect(model.nodes.map((node) => [node.id, node.kind, node.parent, node.dir])).toEqual([
      ["root", "root", undefined, undefined],
      ["back-office", "group", "root", "src/groups/back-office"],
      ["back-office/refunds", "module", "back-office", "src/groups/back-office/refunds"],
      ["shop", "group", "root", "src/groups/shop"],
      ["shop/cart", "module", "shop", "src/groups/shop/cart"],
    ]);
  });

  it("places every feature and records the rule that decided", () => {
    expect(featureOf("src/groups/back-office/refunds/refund.feature")).toMatchObject({
      node: "back-office/refunds",
      nodeOrigin: "path",
    });
    expect(featureOf("features/health.feature")).toMatchObject({ node: "root", nodeOrigin: "root" });
    expect(featureOf("features/tagged.feature")).toMatchObject({ node: "shop", nodeOrigin: "scope-tag" });
  });

  it("lists each node's features and step files", () => {
    const node = model.nodes.find((candidate) => candidate.id === "back-office/refunds");
    expect(node?.files).toEqual({
      steps: ["src/groups/back-office/refunds/refund.ts", "src/groups/back-office/refunds/again.ts"],
      features: ["src/groups/back-office/refunds/refund.feature"],
    });
  });

  it("derives step ids from node, keyword and expression, and numbers repeats within a node", () => {
    const ids = Object.keys(model.steps);
    expect(ids[0]).toBe(deriveStepId("root", "Given", { kind: "cucumber", source: "the service is up" }));
    // The same text on another node is a different step.
    expect(ids[4]).toBe(deriveStepId("back-office/refunds", "Given", { kind: "cucumber", source: "the service is up" }));
    expect(ids[0]).not.toBe(ids[4]);

    const twice = resolveProject({
      ...input,
      steps: [step("same", "src/a.ts"), step("same", "src/b.ts"), step("same", "src/c.ts")],
    });
    const [first, second, third] = Object.keys(twice.steps);
    expect(second).toBe(`${first}-2`);
    expect(third).toBe(`${first}-3`);
  });

  it("gives the same ids however the steps are spread over files", () => {
    const moved = resolveProject({
      ...input,
      steps: input.steps.map((entry) => ({ ...entry, source: { ...entry.source, line: 99 } })),
    });
    expect(Object.keys(moved.steps)).toEqual(Object.keys(model.steps));
  });

  it("derives scenario ids from the uri and the parser's id", () => {
    const scenarios = featureOf("src/groups/back-office/refunds/refund.feature")?.scenarios ?? [];
    expect(scenarios[0]?.id).toBe(deriveScenarioId("src/groups/back-office/refunds/refund.feature", "s1"));
    expect(scenarios[0]?.id).not.toBe(featureOf("src/groups/shop/cart/cart.feature")?.scenarios[0]?.id);
  });

  it("combines feature, rule and scenario tags", () => {
    const scenarios = featureOf("src/groups/back-office/refunds/refund.feature")?.scenarios ?? [];
    expect(scenarios[0]?.tags).toEqual(["@api", "@smoke"]);
    expect(scenarios[1]).toMatchObject({ tags: ["@api", "@slow"], rule: "Slow ones", examples: 3, kind: "outline" });
  });

  it("gives each node its visible steps, most specific first", () => {
    const visible = (id: string) => {
      const node = model.nodes.find((candidate) => candidate.id === id);
      return node?.visible.steps.map((stepId) => model.steps[stepId]?.expression.source);
    };
    expect(visible("root")).toEqual(["the service is up"]);
    expect(visible("back-office")).toEqual(["an admin signs in", "the service is up"]);
    expect(visible("back-office/refunds")).toEqual([
      "a refund is requested",
      "the service is up",
      "an admin signs in",
      "the service is up",
    ]);
    expect(visible("shop")).toEqual(["the shopper pays", "the service is up"]);
  });

  it("lists every step on every node under global scoping, in registration order", () => {
    const global = resolveProject({
      ...input,
      config: { ...input.config, modules: { ...input.config.modules, stepScoping: "global" } },
    });
    expect(global.scoping).toBe("global");
    for (const node of global.nodes) {
      expect(node.visible.steps).toEqual(Object.keys(global.steps));
    }
  });

  it("marks everything selected when nothing is asked for", () => {
    expect(model.diagnostics).toEqual([]);
    expect(model.nodes.every((node) => node.selected)).toBe(true);
    expect(model.features.filter((feature) => feature.scenarios.length > 0).every((feature) => feature.selected)).toBe(true);
  });

  it("marks nodes, features and scenarios selected or not, and removes nothing", () => {
    const narrowed = resolveProject(input, { groups: ["shop"] });
    expect(narrowed.features).toHaveLength(4);
    expect(narrowed.nodes.map((node) => [node.id, node.selected])).toEqual([
      ["root", false],
      ["back-office", false],
      ["back-office/refunds", false],
      ["shop", true],
      ["shop/cart", true],
    ]);
    expect(narrowed.features.map((feature) => [feature.uri, feature.selected])).toEqual([
      ["src/groups/back-office/refunds/refund.feature", false],
      ["src/groups/shop/cart/cart.feature", true],
      ["features/health.feature", false],
      ["features/tagged.feature", true],
    ]);
    expect(narrowed.selection).toEqual({ groups: ["shop"], modules: [], paths: [] });
  });

  it("narrows scenarios by tag expression using the combined tags", () => {
    const slow = resolveProject(input, { tags: "@slow and @api" });
    const scenarios = slow.features.flatMap((feature) => feature.scenarios.map((s) => [s.name, s.selected]));
    expect(scenarios).toEqual([
      ["Fast refund", false],
      ["Slow refund", true],
      ["Add", false],
      ["Up", false],
    ]);
    expect(slow.features[0]?.selected).toBe(true);
    expect(slow.features[1]?.selected).toBe(false);
    expect(slow.selection.tags).toBe("@slow and @api");
  });

  it("treats paths and the node selection as an intersection", () => {
    const both = resolveProject(input, { groups: ["shop"], paths: ["src/groups/shop/cart"] });
    expect(both.features.filter((f) => f.selected).map((f) => f.uri)).toEqual(["src/groups/shop/cart/cart.feature"]);
    const byFile = resolveProject(input, { paths: ["src/groups/shop/cart/cart.feature"] });
    expect(byFile.features.filter((f) => f.selected).map((f) => f.uri)).toEqual(["src/groups/shop/cart/cart.feature"]);
    expect(byFile.diagnostics).toEqual([]);
  });

  it("reports selection errors without throwing", () => {
    const bad = resolveProject(input, { groups: ["ghost"], modules: ["nope"] });
    expect(bad.diagnostics.map((d) => d.code)).toEqual(["AM1201", "AM1202", "AM1205"]);
    expect(bad.features.some((feature) => feature.selected)).toBe(false);
  });

  it.each([
    ["its id", "back-office/refunds", "back-office/refunds"],
    ["the colon form", "back-office:refunds", "back-office/refunds"],
    ["its name alone", "refunds", "back-office/refunds"],
  ])("AM1201 suggests -m when -g was given a module by %s", (_form, given, suggested) => {
    const [first] = resolveProject(input, { groups: [given] }).diagnostics;
    expect(first?.code).toBe("AM1201");
    expect(first?.message).toContain(`"${given}" is a module, not a group: use -m ${suggested}.`);
  });

  it("AM1201 suggests nothing for a name no group or module has", () => {
    const [first] = resolveProject(input, { groups: ["ghost/refunds"] }).diagnostics;
    expect(first?.message).not.toContain("-m");
  });

  it("warns with AM1204 when an explicit path is entirely outside the selection", () => {
    const outside = resolveProject(input, { groups: ["shop"], paths: ["src/groups/back-office/refunds/refund.feature"] });
    expect(outside.diagnostics.map((d) => [d.code, d.severity])).toEqual([
      ["AM1204", "warning"],
      ["AM1205", "warning"],
    ]);
    expect(outside.diagnostics[0]?.uri).toBe("src/groups/back-office/refunds/refund.feature");
  });

  it("does not warn with AM1204 for a path that holds the selected nodes, or when nothing is selected", () => {
    expect(resolveProject(input, { groups: ["shop"], paths: ["src/groups"] }).diagnostics).toEqual([]);
    expect(resolveProject(input, { paths: ["src/groups/back-office"] }).diagnostics).toEqual([]);
  });

  it("warns with AM1205 when the selection matches no scenarios", () => {
    const none = resolveProject(input, { tags: "@nothing" });
    expect(none.diagnostics.map((d) => d.code)).toEqual(["AM1205"]);
  });

  it("falls back to the nearest declared node for a @scope tag that names an undeclared one, with AM2108", () => {
    const tagged = resolveProject({
      ...input,
      features: [
        { uri: "features/a.feature", name: "A", tags: ["@scope(shop:wishlist)"] },
        { uri: "features/b.feature", name: "B", tags: ["@scope(ghost)"] },
        { uri: "features/c.feature", name: "C", tags: ["@scope(back-office:refunds:deep)"] },
      ],
    });
    expect(tagged.features.map((f) => f.node)).toEqual(["shop", "root", "back-office/refunds"]);
    expect(tagged.diagnostics.map((d) => [d.code, d.severity, d.uri])).toEqual([
      ["AM2108", "warning", "features/a.feature"],
      ["AM2108", "error", "features/b.feature"],
      ["AM2108", "warning", "features/c.feature"],
    ]);
  });

  it("has a rev that follows the content and not the root folder", () => {
    expect(resolveProject(input).rev).toBe(model.rev);
    expect(resolveProject({ ...input, root: "/elsewhere" }).rev).toBe(model.rev);
    expect(resolveProject(input, { groups: ["shop"] }).rev).not.toBe(model.rev);
    expect(resolveProject({ ...input, configFile: { path: "autometa.config.ts", hash: "def" } }).rev).not.toBe(model.rev);
    expect(resolveProject({ ...input, features: input.features.slice(1) }).rev).not.toBe(model.rev);
  });

  it("is plain data that survives JSON", () => {
    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
  });

  it("throws the parser's error for a tag expression that does not parse", () => {
    expect(() => resolveProject(input, { tags: "@a and (" })).toThrow();
  });
});

describe("a group whose root is the project root", () => {
  const dotted = resolveProject(
    {
      root: "/work/project",
      config: { modules: { stepScoping: "scoped", groups: { app: { root: ".", modules: ["auth", { name: "billing", submodules: ["invoices"] }] } } } },
      features: [
        { uri: "auth/login.feature", name: "Login", scenarios: [{ id: "s1", name: "Log in", line: 2, kind: "scenario" as const }] },
        { uri: "billing/invoices/pay.feature", name: "Pay", scenarios: [{ id: "s1", name: "Pay", line: 2, kind: "scenario" as const }] },
      ],
      steps: [step("in auth", "auth/steps.ts")],
    },
    { modules: ["auth"], paths: ["auth"] }
  );

  it("gives modules folders with no leading slash", () => {
    expect(dotted.nodes.map((node) => [node.id, node.dir])).toEqual([
      ["root", undefined],
      ["app", ""],
      ["app/auth", "auth"],
      ["app/billing", "billing"],
      ["app/billing/invoices", "billing/invoices"],
    ]);
  });

  it("selects by path and explains without errors", () => {
    expect(dotted.diagnostics).toEqual([]);
    expect(dotted.features.map((f) => [f.uri, f.node, f.selected])).toEqual([
      ["auth/login.feature", "app/auth", true],
      ["billing/invoices/pay.feature", "app/billing/invoices", false],
    ]);
    expect(explain(dotted, "auth/login.feature")?.reason).toContain('"auth", the folder of module "app/auth"');
  });
});

describe("a group whose root is an ancestor of the project root", () => {
  const model = resolveProject(
    {
      root: "/work/project",
      config: { modules: { stepScoping: "scoped", groups: { all: { root: "..", modules: ["project", "sibling"] } } } },
      features: [
        { uri: "features/a.feature", name: "A", scenarios: [{ id: "s1", name: "A", line: 2, kind: "scenario" as const }] },
        { uri: "../sibling/b.feature", name: "B", scenarios: [{ id: "s1", name: "B", line: 2, kind: "scenario" as const }] },
      ],
      steps: [step("in the project", "steps/a.ts"), step("in the sibling", "../sibling/s.ts")],
    },
    { groups: ["all"], paths: ["features"] }
  );

  it("places project files inside the group and keeps the path overlap check working", () => {
    expect(model.features.map((f) => [f.uri, f.node, f.selected])).toEqual([
      ["features/a.feature", "all/project", true],
      ["../sibling/b.feature", "all/sibling", false],
    ]);
    expect(model.nodes.map((node) => node.dir)).toEqual([undefined, "..", "", "../sibling"]);
    expect(model.diagnostics).toEqual([]);
  });
});

describe("selecting the project root with a path", () => {
  it("covers every feature whatever else is listed", () => {
    for (const paths of [["."], [".", "src/groups/shop/cart"], ["src/groups/shop/cart", "./"], ["./", " "]]) {
      const selected = resolveProject(input, { paths });
      expect(selected.features.filter((f) => f.scenarios.length > 0).every((f) => f.selected), paths.join()).toBe(true);
      expect(selected.diagnostics).toEqual([]);
    }
    expect(resolveProject(input, { paths: [".", "sub"] }).selection.paths).toEqual([".", "sub"]);
  });

  it("combines with a group selection as an intersection", () => {
    const selected = resolveProject(input, { groups: ["shop"], paths: [".", "src/groups/shop/cart"] });
    expect(selected.features.filter((f) => f.selected).map((f) => f.uri)).toEqual([
      "src/groups/shop/cart/cart.feature",
      "features/tagged.feature",
    ]);
    expect(selected.features.find((f) => f.uri === "src/groups/shop/cart/cart.feature")?.selected).toBe(true);
    expect(selected.features.find((f) => f.uri === "src/groups/back-office/refunds/refund.feature")?.selected).toBe(false);
  });
});

describe("explain", () => {
  it("says which rule decided the node and lists visible and hidden steps", () => {
    const explanation = explain(model, "src/groups/back-office/refunds/refund.feature");
    expect(explanation).toMatchObject({
      node: { id: "back-office/refunds", kind: "module" },
      nodeOrigin: "path",
      scoping: "scoped",
    });
    expect(explanation?.reason).toContain('"src/groups/back-office/refunds"');
    expect(explanation?.visible.map((s) => s.expression.source)).toEqual([
      "a refund is requested",
      "the service is up",
      "an admin signs in",
      "the service is up",
    ]);
    expect(explanation?.hidden.map((h) => [h.step.expression.source, h.definedOn])).toEqual([["the shopper pays", "shop"]]);
  });

  it("explains a @scope tag", () => {
    expect(explain(model, "features/tagged.feature")?.reason).toBe('Its @scope tag names group "shop".');
  });

  it("explains a root feature and carries AM2108 findings", () => {
    expect(explain(model, "features/health.feature")?.reason).toContain("runs on the root");
    const ghost = resolveProject({
      ...input,
      features: [{ uri: "features/b.feature", name: "B", tags: ["@scope(ghost)"] }],
    });
    expect(explain(ghost, "features/b.feature")?.diagnostics.map((d) => d.code)).toEqual(["AM2108"]);
  });

  it("has nothing hidden under global scoping", () => {
    const global = resolveProject({
      ...input,
      config: { ...input.config, modules: { ...input.config.modules, stepScoping: "global" } },
    });
    expect(explain(global, "src/groups/shop/cart/cart.feature")?.hidden).toEqual([]);
  });

  it("returns undefined for a feature the model does not hold", () => {
    expect(explain(model, "features/missing.feature")).toBeUndefined();
  });

  it("formats an explanation as plain text", () => {
    const text = formatExplanation(explain(model, "src/groups/shop/cart/cart.feature") as never);
    expect(text).toContain('src/groups/shop/cart/cart.feature runs on module "shop/cart".');
    expect(text).toContain("Step scoping is on");
    expect(text).toContain('Given "the shopper pays"  [shop]  (src/groups/shop/shop.ts:3)');
    expect(text).toContain("Steps it does not see (3):");
    expect(text).toContain('Defined on "back-office", which a feature on "shop/cart" does not see.');
  });
});

describe("tags on an Examples block", () => {
  const withOutline = (tags: string): ReturnType<typeof resolveProject> =>
    resolveProject(
      {
        root: "/work/project",
        config: { roots: { features: ["features"] } },
        features: [
          {
            uri: "features/rates.feature",
            name: "Rates",
            scenarios: [
              { id: "o", name: "Rate by country", line: 3, kind: "outline", tags: ["@api"], examples: 4, exampleTags: [[], ["@slow"], ["@smoke"]], exampleRows: [1, 2, 1] },
              { id: "p", name: "Plain", line: 20, kind: "scenario", tags: [] },
            ],
          },
        ],
        steps: [],
      },
      { tags }
    );

  it("keeps an outline when a tag is on only one of its Examples blocks, as a run does", () => {
    const smoke = withOutline("@smoke and @api");

    expect(smoke.features[0]?.scenarios.map((scenario) => scenario.selected)).toEqual([true, false]);
    expect(smoke.features[0]?.selected).toBe(true);
  });

  it("drops the outline when no block can satisfy the expression", () => {
    expect(withOutline("@smoke and @slow").features[0]?.scenarios[0]?.selected).toBe(false);
    // A block without tags still lets the outline's own tags decide.
    expect(withOutline("not @slow and @api").features[0]?.scenarios[0]?.selected).toBe(true);
  });

  it("keeps a rule's own tags on its scenarios, so rule hooks can match the feature's and the rule's tags", () => {
    const model = resolveProject(
      {
        root: "/work/project",
        config: { roots: { features: ["features"] } },
        features: [
          {
            uri: "features/refunds.feature",
            name: "Refunds",
            tags: ["@feature"],
            scenarios: [
              { id: "r", name: "In a rule", line: 3, kind: "scenario", rule: "Partial", tags: ["@scenario"], ruleTags: ["@rule"] },
              { id: "p", name: "Plain", line: 9, kind: "scenario", tags: [] },
            ],
          },
        ],
        steps: [],
      },
      {}
    );

    expect(model.features[0]?.scenarios.map((scenario) => scenario.ruleTags)).toEqual([["@rule"], undefined]);
  });

  it("keeps each Examples block's own tags on the outline, so code matching tags sees what a run's rows carry", () => {
    const outline = withOutline("@api").features[0]?.scenarios[0];

    expect(outline?.exampleTags).toEqual([[], ["@slow"], ["@smoke"]]);
    expect(withOutline("@api").features[0]?.scenarios[1]?.exampleTags).toBeUndefined();
  });

  it("counts only the rows of the Examples blocks the expression keeps", () => {
    const outline = (tags: string) => withOutline(tags).features[0]?.scenarios[0];

    expect(outline("@smoke and @api")).toMatchObject({ examples: 4, selectedExamples: 1 });
    expect(outline("@slow and @api")).toMatchObject({ selectedExamples: 2 });
    // The untagged block and the @smoke block keep the outline's own tags' meaning: 1 + 1 rows.
    expect(outline("not @slow and @api")).toMatchObject({ selectedExamples: 2 });
    // Everything kept: nothing to say beyond `examples`.
    expect(outline("@api")?.selectedExamples).toBeUndefined();
  });

  it("records which Examples blocks the expression keeps, only when it keeps some and not all", () => {
    const outline = (tags: string) => withOutline(tags).features[0]?.scenarios[0];

    expect(outline("@smoke and @api")?.keptBlocks).toEqual([2]);
    expect(outline("@slow and @api")?.keptBlocks).toEqual([1]);
    expect(outline("not @slow and @api")?.keptBlocks).toEqual([0, 2]);
    // Every block runs: nothing to record. No block runs: the outline is not selected, and nothing is recorded.
    expect(outline("@api")?.keptBlocks).toBeUndefined();
    expect(outline("@smoke and @slow")?.keptBlocks).toBeUndefined();
  });
});

describe("RegExp step ids and flags", () => {
  const menu = { kind: "regexp" as const, source: "^the menu$" };
  const regexp = (flags: string, file: string): StepInput => ({
    keyword: "Given",
    expression: { kind: "regexp", source: "^the menu$", flags },
    source: { file, line: 3 },
  });

  it("gives a flagged RegExp an id of its own, apart from the flagless RegExp of the same source", () => {
    expect(deriveStepId("root", "Given", { ...menu, flags: "i" })).not.toBe(deriveStepId("root", "Given", { ...menu, flags: "" }));
    expect(deriveStepId("root", "Given", { ...menu, flags: "i" })).not.toBe(deriveStepId("root", "Given", { ...menu, flags: "m" }));
  });

  it("keeps a flagless RegExp's id byte-identical: the hash of node, keyword, kind and source", () => {
    expect(deriveStepId("root", "Given", { ...menu, flags: "" })).toBe(shortHash("root", "Given", "regexp", "^the menu$"));
  });

  it("does not let a flagged RegExp collide with a flagless one whose source ends in the flag letter", () => {
    const flagless = deriveStepId("root", "Given", { kind: "regexp", source: "^the menu$|i", flags: "" });
    expect(flagless).not.toBe(deriveStepId("root", "Given", { ...menu, flags: "i" }));
  });

  it("does not number a flagged RegExp as a repeat of the flagless one with the same source", () => {
    const model = resolveProject({ ...input, steps: [regexp("", "src/a.ts"), regexp("i", "src/b.ts")] });
    const ids = Object.keys(model.steps);
    expect(ids).toHaveLength(2);
    expect(ids.every((id) => !id.includes("-"))).toBe(true);
  });

  it("gives each of the two the same id whichever is registered first", () => {
    const forward = resolveProject({ ...input, steps: [regexp("", "src/a.ts"), regexp("i", "src/b.ts")] });
    const backward = resolveProject({ ...input, steps: [regexp("i", "src/b.ts"), regexp("", "src/a.ts")] });
    expect(Object.keys(forward.steps).sort()).toEqual(Object.keys(backward.steps).sort());
    const idOfFlagged = (model: typeof forward) => Object.values(model.steps).find((step) => step.expression.kind === "regexp" && step.expression.flags === "i")?.id;
    expect(idOfFlagged(forward)).toBe(idOfFlagged(backward));
  });

  it("leaves Cucumber expression ids as they were", () => {
    expect(deriveStepId("root", "Given", { kind: "cucumber", source: "the menu" })).toBe(shortHash("root", "Given", "cucumber", "the menu"));
  });
});
