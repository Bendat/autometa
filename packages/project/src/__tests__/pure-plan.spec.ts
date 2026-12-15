import { ParameterType, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";
import { describe, expect, it } from "vitest";

import {
  planProject,
  resolveProject,
  type PlanLive,
  type PlanLiveEnvironment,
  type ProjectInput,
  type ProjectModel,
  type ScenarioStep,
  type StepInput,
} from "../pure";

const step = (
  source: string,
  file?: string,
  keyword: StepInput["keyword"] = "Given",
  kind: "cucumber" | "regexp" = "cucumber"
): StepInput => ({
  keyword,
  expression: kind === "cucumber" ? { kind, source } : { kind, source, flags: "" },
  ...(file ? { source: { file, line: 3 } } : {}),
});

const use = (text: string, line: number, written = "Given", extra: Partial<ScenarioStep> = {}): ScenarioStep => ({
  keyword: written === "Given" || written === "When" || written === "Then" ? written : "Step",
  written,
  text,
  line,
  ...extra,
});

const config = (scoping: "scoped" | "global"): ProjectInput["config"] => ({
  roots: { features: ["features", "src"] },
  modules: {
    stepScoping: scoping,
    groups: {
      "back-office": { root: "src/groups/back-office", modules: ["refunds", "invoices"] },
      shop: { root: "src/groups/shop", modules: ["cart"] },
    },
  },
});

const REFUND = "src/groups/back-office/refunds/refund.feature";
const CART = "src/groups/shop/cart/cart.feature";

const build = (
  steps: StepInput[],
  features: { uri: string; scenarios: ScenarioStep[][] }[],
  options: { scoping?: "scoped" | "global"; definitions?: boolean; selection?: Parameters<typeof resolveProject>[1] } = {}
): ProjectModel =>
  resolveProject(
    {
      root: "/work/project",
      config: config(options.scoping ?? "scoped"),
      features: features.map((feature) => ({
        uri: feature.uri,
        name: feature.uri,
        scenarios: feature.scenarios.map((steps, position) => ({
          id: `s${position + 1}`,
          name: `Scenario ${position + 1}`,
          line: 3 + position * 10,
          kind: "scenario" as const,
          steps,
        })),
      })),
      steps,
      definitions: options.definitions ?? true,
    },
    options.selection
  );

const results = (model: ProjectModel) =>
  planProject(model).scenarios.flatMap((scenario) => scenario.steps.map((entry) => [entry.text, entry.status] as const));

const STEPS: StepInput[] = [
  step("the service is up", "src/steps/root.ts"),
  step("an admin signs in", "src/groups/back-office/admin.ts"),
  step("a refund is requested", "src/groups/back-office/refunds/refund.ts", "When"),
  step("an invoice is due", "src/groups/back-office/invoices/invoices.ts"),
  step("the shopper pays", "src/groups/shop/shop.ts"),
];

describe("planProject: binding", () => {
  it("binds steps on the feature's node, its group and the root", () => {
    const model = build(STEPS, [
      {
        uri: REFUND,
        scenarios: [[use("the service is up", 4), use("an admin signs in", 5, "And"), use("a refund is requested", 6, "When")]],
      },
    ]);
    const plan = planProject(model);
    expect(plan.scenarios).toHaveLength(1);
    expect(plan.scenarios[0]?.steps.map((entry) => entry.status)).toEqual(["bound", "bound", "bound"]);
    expect(plan.diagnostics.filter((entry) => entry.severity !== "info")).toEqual([]);
    const bound = plan.scenarios[0]?.steps.map((entry) => model.steps[entry.step as string]?.expression.source);
    expect(bound).toEqual(["the service is up", "an admin signs in", "a refund is requested"]);
  });

  it("reports a step nothing defines as undefined (AM2101)", () => {
    const model = build(STEPS, [{ uri: REFUND, scenarios: [[use("the moon is full", 4)]] }]);
    const plan = planProject(model);
    expect(plan.scenarios[0]?.steps[0]).toMatchObject({ status: "undefined", keyword: "Given", line: 4 });
    expect(plan.diagnostics).toContainEqual(
      expect.objectContaining({ code: "AM2101", severity: "error", uri: REFUND, line: 4, node: "back-office/refunds" })
    );
  });

  it("reports a step defined only on a node the feature cannot see as out of scope (AM2103)", () => {
    const model = build(STEPS, [{ uri: CART, scenarios: [[use("an admin signs in", 4)]] }]);
    const step0 = planProject(model).scenarios[0]?.steps[0];
    expect(step0?.status).toBe("out-of-scope");
    expect(step0?.candidates?.map((id) => model.steps[id]?.node)).toEqual(["back-office"]);
    expect(planProject(model).diagnostics).toContainEqual(expect.objectContaining({ code: "AM2103", severity: "error", uri: CART }));
  });

  it("uses AM2104 when the definition is in a sibling module", () => {
    const model = build(STEPS, [{ uri: REFUND, scenarios: [[use("an invoice is due", 4)]] }]);
    expect(planProject(model).diagnostics).toContainEqual(expect.objectContaining({ code: "AM2104", uri: REFUND }));
    // A module reaching into another group's module is AM2103: they are not siblings.
    const cross = build(STEPS, [{ uri: CART, scenarios: [[use("an invoice is due", 4)]] }]);
    expect(planProject(cross).diagnostics).toContainEqual(expect.objectContaining({ code: "AM2103" }));
  });

  it("lets a more specific node's definition win over a broader one's, and records what it shadows", () => {
    const model = build(
      [step("a user is signed in", "src/steps/root.ts"), step("a user is signed in", "src/groups/back-office/admin.ts")],
      [{ uri: "src/groups/back-office/login.feature", scenarios: [[use("a user is signed in", 4)]] }]
    );
    const [entry] = planProject(model).scenarios[0]?.steps ?? [];
    expect(entry?.status).toBe("bound");
    expect(model.steps[entry?.step as string]?.node).toBe("back-office");
    expect(entry?.shadows).toHaveLength(1);
  });

  it("reports two definitions on one node as ambiguous (AM2102), candidates in registration order", () => {
    const model = build(
      [step("a tied step", "src/steps/a.ts"), step("a tied {word}", "src/steps/b.ts"), step("nothing", "src/steps/c.ts")],
      [{ uri: "features/tie.feature", scenarios: [[use("a tied step", 4)]] }]
    );
    const [entry] = planProject(model).scenarios[0]?.steps ?? [];
    expect(entry?.status).toBe("ambiguous");
    expect(entry?.candidates?.map((id) => model.steps[id]?.expression.source)).toEqual(["a tied step", "a tied {word}"]);
    expect(planProject(model).diagnostics).toContainEqual(expect.objectContaining({ code: "AM2102", severity: "error", uri: "features/tie.feature" }));
  });

  it("keeps a feature's own node first under global scoping, where every definition is visible", () => {
    const model = build(
      [
        step("a user is signed in", "src/steps/root.ts"),
        step("a user is signed in", "src/groups/back-office/admin.ts"),
        step("a user is signed in", "src/groups/shop/shop.ts"),
        step("the shopper pays", "src/groups/shop/shop.ts"),
      ],
      [
        { uri: "src/groups/back-office/login.feature", scenarios: [[use("a user is signed in", 4), use("the shopper pays", 5)]] },
        { uri: "features/home.feature", scenarios: [[use("a user is signed in", 4)]] },
      ],
      { scoping: "global" }
    );
    const plan = planProject(model);
    const [login, home] = plan.scenarios;
    expect(model.steps[login?.steps[0]?.step as string]?.node).toBe("back-office");
    expect(model.steps[home?.steps[0]?.step as string]?.node).toBe("root");
    // Visible everywhere, so a shop-only step is bound for an back-office feature.
    expect(login?.steps[1]?.status).toBe("bound");
    expect(plan.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
  });

  it("matches And, But and * against any keyword and Given, When, Then against their own", () => {
    const model = build(
      [step("it happens", "src/steps/a.ts", "When"), step("a thing", "src/steps/a.ts", "Then")],
      [
        {
          uri: "features/k.feature",
          scenarios: [[use("it happens", 3, "Given"), use("it happens", 4, "And"), use("it happens", 5, "*"), use("a thing", 6, "Then")]],
        },
      ]
    );
    expect(results(model)).toEqual([
      ["it happens", "undefined"],
      ["it happens", "bound"],
      ["it happens", "bound"],
      ["a thing", "bound"],
    ]);
  });

  it("lets a `Step` definition (registered with And or But) run only an And, But or * step", () => {
    const model = build([step("anything goes", "src/steps/a.ts", "Step")], [
      {
        uri: "features/k.feature",
        scenarios: [[use("anything goes", 3, "Given"), use("anything goes", 4, "Then"), use("anything goes", 5, "And"), use("anything goes", 6, "*")]],
      },
    ]);
    expect(results(model).map(([, status]) => status)).toEqual(["undefined", "undefined", "bound", "bound"]);
  });

  it("binds a Given step to the Given definition when an And definition has the same text", () => {
    const model = build([step("a thing", "src/steps/a.ts", "Given"), step("a thing", "src/steps/a.ts", "Step")], [
      { uri: "features/k.feature", scenarios: [[use("a thing", 3, "Given"), use("a thing", 4, "And")]] },
    ]);
    const plan = planProject(model);
    // The And step is a wildcard, so both definitions fit it; the Given step only fits the Given one.
    expect(plan.scenarios[0]?.steps.map((entry) => entry.status)).toEqual(["bound", "ambiguous"]);
    expect(plan.diagnostics.filter((entry) => entry.code === "AM2102")).toHaveLength(1);
  });

  it("matches regular expressions and typed Cucumber expressions", () => {
    const model = build(
      [
        step("I have {int} cucumbers", "src/steps/a.ts"),
        step("^the cart holds (\\d+) items$", "src/steps/a.ts", "Given", "regexp"),
        step('a {string} message', "src/steps/a.ts"),
      ],
      [
        {
          uri: "features/k.feature",
          scenarios: [[use("I have 42 cucumbers", 3), use("I have many cucumbers", 4), use("the cart holds 3 items", 5), use('a "hello" message', 6)]],
        },
      ]
    );
    expect(results(model)).toEqual([
      ["I have 42 cucumbers", "bound"],
      ["I have many cucumbers", "undefined"],
      ["the cart holds 3 items", "bound"],
      ['a "hello" message', "bound"],
    ]);
  });

  it("matches an outline once per example text, and reports the text that failed", () => {
    const model = build(
      [step("a {word} coffee", "src/steps/a.ts"), step("a large coffee", "src/steps/a.ts")],
      [
        {
          uri: "features/o.feature",
          scenarios: [[use("a <size> coffee", 3, "Given", { expansions: ["a small coffee", "a large coffee"] })]],
        },
      ]
    );
    const [entry] = planProject(model).scenarios[0]?.steps ?? [];
    expect(entry).toMatchObject({ status: "ambiguous", example: "a large coffee" });

    const ok = build([step("a {word} coffee", "src/steps/a.ts")], [
      { uri: "features/o.feature", scenarios: [[use("a <size> coffee", 3, "Given", { expansions: ["a small coffee", "a 2 coffee"] })]] },
    ]);
    expect(planProject(ok).scenarios[0]?.steps[0]?.status).toBe("bound");
  });

  it("reports a Background step once however many scenarios run it, but counts each use", () => {
    const model = build(STEPS, [
      {
        uri: REFUND,
        scenarios: [
          [use("the moon is full", 2, "Given", { background: true }), use("the service is up", 5)],
          [use("the moon is full", 2, "Given", { background: true }), use("the service is up", 15)],
        ],
      },
    ]);
    const plan = planProject(model);
    expect(plan.diagnostics.filter((entry) => entry.code === "AM2101")).toHaveLength(1);
    const root = Object.values(model.steps).find((entry) => entry.expression.source === "the service is up");
    expect(plan.usage[root?.id as string]).toEqual({ uses: 2, blocked: 0 });
  });
});

describe("planProject: definitions", () => {
  it("reports a definition no scenario uses as unused (AM2109, info)", () => {
    const model = build(STEPS, [{ uri: REFUND, scenarios: [[use("the service is up", 4)]] }]);
    const plan = planProject(model);
    expect(plan.wholeProject).toBe(true);
    expect(plan.unused.map((id) => model.steps[id]?.expression.source).sort()).toEqual([
      "a refund is requested",
      "an admin signs in",
      "an invoice is due",
      "the shopper pays",
    ]);
    expect(plan.diagnostics.filter((entry) => entry.code === "AM2109").every((entry) => entry.severity === "info")).toBe(true);
  });

  it("counts an ambiguous step's candidates as used, and an out-of-scope match as blocked, not unused", () => {
    const model = build(
      [step("a tied step", "src/steps/a.ts"), step("a tied {word}", "src/steps/b.ts"), step("an admin signs in", "src/groups/back-office/admin.ts")],
      [
        { uri: "features/tie.feature", scenarios: [[use("a tied step", 4)]] },
        { uri: CART, scenarios: [[use("an admin signs in", 4)]] },
      ]
    );
    const plan = planProject(model);
    expect(plan.unused).toEqual([]);
    const admin = Object.values(model.steps).find((entry) => entry.expression.source === "an admin signs in");
    expect(plan.usage[admin?.id as string]).toEqual({ uses: 0, blocked: 1 });
  });

  it("reports unused only on the selected nodes, and counts every scenario of the project as a use", async () => {
    const model = build(
      STEPS,
      [
        { uri: REFUND, scenarios: [[use("the service is up", 4)]] },
        { uri: "src/groups/back-office/refunds/other.feature", scenarios: [[use("an admin signs in", 4)]] },
        { uri: CART, scenarios: [[use("the shopper pays", 4)]] },
      ],
      { selection: { groups: ["back-office"], paths: [REFUND] } }
    );
    const plan = planProject(model);
    expect(plan.wholeProject).toBe(false);
    expect(plan.scenarios).toHaveLength(1);
    // "an admin signs in" is used only by a feature outside the selection, and the shop's and the root's
    // steps are not on a selected node: neither is reported.
    expect(plan.unused.map((id) => model.steps[id]?.expression.source).sort()).toEqual([
      "a refund is requested",
      "an invoice is due",
    ]);
  });

  it("reports two definitions with the same expression on one node (AM2107)", () => {
    const model = build(
      [step("a twin", "src/steps/a.ts"), step("a twin", "src/steps/b.ts"), step("a twin", "src/groups/shop/shop.ts")],
      [{ uri: "features/k.feature", scenarios: [[use("a twin", 3)]] }]
    );
    const twins = planProject(model).diagnostics.filter((entry) => entry.code === "AM2107");
    expect(twins).toHaveLength(1);
    expect(twins[0]).toMatchObject({ severity: "warning", node: "root" });
    expect(twins[0]?.candidates).toHaveLength(2);
  });

  it("does not report a flagged and a flagless RegExp of one source as duplicates (no AM2107), and gives them two ids", () => {
    const menu = (flags: string, file: string): StepInput => ({
      keyword: "Given",
      expression: { kind: "regexp", source: "^the menu$", flags },
      source: { file, line: 3 },
    });
    const model = build(
      [menu("", "src/steps/a.ts"), menu("i", "src/steps/b.ts")],
      [{ uri: "features/k.feature", scenarios: [[use("the menu", 3)]] }]
    );
    expect(planProject(model).diagnostics.filter((entry) => entry.code === "AM2107")).toEqual([]);
    expect(Object.keys(model.steps)).toHaveLength(2);
  });

  it("reports a Cucumber expression that does not compile, and matches it as plain text (AM2106)", () => {
    const registry = new ParameterTypeRegistry();
    const live = liveWith(registry);
    const model = build(
      [step("the {drnk} is hot", "src/steps/a.ts"), step("unbalanced (paren", "src/steps/a.ts")],
      [{ uri: "features/k.feature", scenarios: [[use("the tea is hot", 3), use("unbalanced (paren", 4)]] }]
    );
    const plan = planProject(model, { live });
    const broken = plan.diagnostics.filter((entry) => entry.code === "AM2106");
    expect(broken).toHaveLength(2);
    expect(broken[0]?.message).toContain("plain text");
    // Plain-text fallback: the literal matches itself, nothing else.
    expect(plan.scenarios[0]?.steps.map((entry) => entry.status)).toEqual(["undefined", "bound"]);
  });
});

/** A live table whose every node has one environment, with the registry given. */
const liveWith = (registry: ParameterTypeRegistry): PlanLive => {
  const environment = { getPlan: () => ({ parameterRegistry: registry }) };
  return { environmentOf: () => environment, idOf: new Map(), nodeOf: new Map() };
};

describe("planProject: custom parameter types", () => {
  const model = build(
    [step("a {drinkSize} coffee", "src/steps/a.ts"), step("a large coffee", "src/steps/a.ts")],
    [{ uri: "features/k.feature", scenarios: [[use("a small coffee", 3), use("a large coffee", 4), use("a hot coffee", 5)]] }]
  );

  it("without a live table, matches a custom type approximately and says so", () => {
    const plan = planProject(model);
    // `{drinkSize}` stood in as "any text", so it matches all three; the second also matches its twin.
    expect(plan.scenarios[0]?.steps.map((entry) => entry.status)).toEqual(["bound", "ambiguous", "bound"]);
    expect(plan.limits.join(" ")).toContain("matched approximately");
    expect(plan.diagnostics.filter((entry) => entry.code === "AM2106")).toEqual([]);
  });

  it("with a live table, compiles against the runner's own types and is exact", () => {
    const registry = new ParameterTypeRegistry();
    registry.defineParameterType(new ParameterType("drinkSize", /small|medium|large/, String, (value) => value, false, false));
    const plan = planProject(model, { live: liveWith(registry) });
    expect(plan.scenarios[0]?.steps.map((entry) => entry.status)).toEqual(["bound", "ambiguous", "undefined"]);
    expect(plan.limits).toEqual([]);
  });
});

describe("planProject: each node's own registry", () => {
  const drinkSizes = (): ParameterTypeRegistry => {
    const registry = new ParameterTypeRegistry();
    registry.defineParameterType(new ParameterType("drinkSize", /small|medium|large/, String, (value) => value, false, false));
    return registry;
  };
  /** The root has `root`'s registry and every node under `shop` has `shop`'s. */
  const twoEnvironments = (root: ParameterTypeRegistry, shop: ParameterTypeRegistry): PlanLive => {
    const rootEnvironment = { getPlan: () => ({ parameterRegistry: root, stepsById: new Map() }) };
    const shopEnvironment = { getPlan: () => ({ parameterRegistry: shop, stepsById: new Map() }) };
    return {
      environmentOf: (node) => (node === "shop" || node.startsWith("shop/") ? shopEnvironment : rootEnvironment),
      idOf: new Map(),
      nodeOf: new Map(),
    };
  };

  it("compiles a definition against the parameter types of its own node, not those of the feature that runs it", () => {
    const model = build([step("a {drinkSize} coffee", "src/steps/a.ts")], [
      { uri: CART, scenarios: [[use("a small coffee", 3)]] },
      { uri: "features/home.feature", scenarios: [[use("a small coffee", 3)]] },
    ]);
    // `{drinkSize}` exists in the shop's registry only; the definition is the root's, so neither feature can use it.
    const plan = planProject(model, { live: twoEnvironments(new ParameterTypeRegistry(), drinkSizes()) });
    const [cart, home] = plan.scenarios;
    expect(cart?.steps[0]?.status).toBe("undefined");
    expect(home?.steps[0]?.status).toBe("undefined");
    expect(plan.diagnostics.filter((entry) => entry.code === "AM2106")).toHaveLength(1);
  });

  it("finds a hidden definition through its own registry, so the step is out of scope rather than undefined", () => {
    // Only the shop environment defines {drinkSize}; the root feature cannot see the shop's step.
    const model = build([step("a {drinkSize} coffee", "src/groups/shop/shop.ts")], [
      { uri: "features/home.feature", scenarios: [[use("a small coffee", 3)]] },
    ]);
    const plan = planProject(model, { live: twoEnvironments(new ParameterTypeRegistry(), drinkSizes()) });
    expect(plan.scenarios[0]?.steps[0]?.status).toBe("out-of-scope");
    expect(plan.diagnostics.map((entry) => entry.code)).toContain("AM2103");
    expect(plan.diagnostics.map((entry) => entry.code)).not.toContain("AM2101");
    expect(plan.unused).toEqual([]);
  });

  it("reads each environment's plan once however many steps and definitions are matched", () => {
    const plans = (texts: number): number => {
      const definitions = Array.from({ length: 6 }, (_, index) => step(`a {drinkSize} coffee number ${index}`, "src/groups/shop/shop.ts"));
      const model = build(definitions, [
        {
          uri: CART,
          scenarios: [Array.from({ length: texts }, (_, index) => use(`a small coffee number ${index % 6}`, 3 + index))],
        },
      ]);
      let calls = 0;
      const counting = (registry: ParameterTypeRegistry): PlanLiveEnvironment => ({
        getPlan: () => {
          calls += 1;
          return { parameterRegistry: registry, stepsById: new Map() };
        },
      });
      const root = counting(new ParameterTypeRegistry());
      const shop = counting(drinkSizes());
      const live: PlanLive = {
        environmentOf: (node) => (node === "shop" || node.startsWith("shop/") ? shop : root),
        idOf: new Map(),
        nodeOf: new Map(),
      };
      planProject(model, { live });
      return calls;
    };
    const few = plans(2);
    const many = plans(30);
    // The same handful of reads (one per environment), not a read per candidate.
    expect(many).toBe(few);
    expect(many).toBeLessThanOrEqual(4);
  });
});

describe("planProject: usage of outline rows", () => {
  const outline = (): ScenarioStep => use("a <size> coffee", 3, "Given", { expansions: ["a small coffee", "a large coffee"] });

  it("keeps the definition a bound row runs when another row is undefined", () => {
    const model = build([step("a small coffee", "src/steps/a.ts")], [{ uri: "features/k.feature", scenarios: [[outline()]] }]);
    const plan = planProject(model);
    expect(plan.scenarios[0]?.steps[0]?.status).toBe("undefined");
    expect(plan.unused).toEqual([]);
    expect(Object.values(plan.usage)).toEqual([{ uses: 1, blocked: 0 }]);
  });

  it("keeps the candidates of every failing row", () => {
    const model = build(
      [step("a small coffee", "src/groups/shop/shop.ts"), step("a large coffee", "src/groups/back-office/admin.ts")],
      [{ uri: "features/k.feature", scenarios: [[outline()]] }]
    );
    const plan = planProject(model);
    expect(plan.scenarios[0]?.steps[0]?.status).toBe("out-of-scope");
    expect(plan.unused).toEqual([]);
    expect(Object.values(plan.usage)).toEqual([
      { uses: 0, blocked: 1 },
      { uses: 0, blocked: 1 },
    ]);
  });

  it("counts a definition once per scenario, however many steps and rows refer to it", () => {
    const model = build(
      [step("a {word} coffee", "src/steps/a.ts")],
      [
        {
          uri: "features/k.feature",
          scenarios: [[outline(), use("a small coffee", 4, "And"), use("a large coffee", 5, "And")], [use("a small coffee", 4)]],
        },
      ]
    );
    expect(Object.values(planProject(model).usage)).toEqual([{ uses: 2, blocked: 0 }]);
  });
});

describe("planProject: global registration order", () => {
  const twins = (): StepInput[] => [
    step("a user is signed in", "src/steps/root.ts"),
    step("a user is signed in", "src/groups/shop/shop.ts"),
  ];

  it("takes the first definition registered when the live table lists no order", () => {
    const model = build(twins(), [{ uri: CART, scenarios: [[use("a user is signed in", 3)]] }], { scoping: "global" });
    const plan = planProject(model, { live: liveWith(new ParameterTypeRegistry()) });
    const bound = plan.scenarios[0]?.steps[0];
    expect(model.steps[bound?.step as string]?.node).toBe("root");
    expect(bound?.shadows).toHaveLength(1);
    expect(plan.unused.map((id) => model.steps[id]?.node)).toEqual(["shop"]);
  });

  it("still ranks by specificity when scoping is scoped", () => {
    const model = build(twins(), [{ uri: CART, scenarios: [[use("a user is signed in", 3)]] }]);
    const bound = planProject(model).scenarios[0]?.steps[0];
    expect(model.steps[bound?.step as string]?.node).toBe("shop");
  });

  describe("with a live table", () => {
    const overrideModel = (): ProjectModel =>
      build(
        [step("a user is signed in", "src/groups/shop/shop.ts"), step("a user is signed in", "src/groups/shop/cart/cart.ts")],
        [{ uri: CART, scenarios: [[use("a user is signed in", 3)]] }],
        { scoping: "global" }
      );
    const environmentHolding = (objects: readonly object[]): PlanLiveEnvironment => ({
      getPlan: () => ({
        parameterRegistry: new ParameterTypeRegistry(),
        stepsById: new Map(objects.map((object, index) => [`s${index}`, object] as const)),
      }),
    });
    const liveHolding = (model: ProjectModel, held: (inherited: object, override: object) => readonly object[]): PlanLive => {
      const [inherited, override] = [{}, {}];
      const [first, second] = Object.values(model.steps);
      const root = environmentHolding([]);
      const shop = environmentHolding(held(inherited, override));
      return {
        environmentOf: (node) => (node === "shop" || node.startsWith("shop/") ? shop : root),
        idOf: new Map<unknown, string>([
          [inherited, first?.id as string],
          [override, second?.id as string],
        ]),
        nodeOf: new Map(),
      };
    };

    it("takes the order the feature's environment holds its definitions in, the group's own override first", () => {
      const model = overrideModel();
      // Both files sit under the shop group, so the folder stand-in cannot tell them apart and would take
      // the one registered first. The environment holds the module's override before the one it inherits.
      const folder = planProject(model).scenarios[0]?.steps[0];
      expect(model.steps[folder?.step as string]?.node).toBe("shop");

      const live = planProject(model, { live: liveHolding(model, (inherited, override) => [override, inherited]) });
      const bound = live.scenarios[0]?.steps[0];
      expect(model.steps[bound?.step as string]?.node).toBe("shop/cart");
      expect(bound?.shadows).toHaveLength(1);
      // The override runs; only the definition it shadows is unused, not the override.
      expect(live.unused.map((id) => model.steps[id]?.node)).toEqual(["shop"]);
    });

    it("follows the live order the other way too, and falls back to the folder when the environment lists nothing", () => {
      const model = overrideModel();
      const inheritedFirst = planProject(model, { live: liveHolding(model, (inherited, override) => [inherited, override]) });
      expect(model.steps[inheritedFirst.scenarios[0]?.steps[0]?.step as string]?.node).toBe("shop");

      const nothing = planProject(model, { live: liveHolding(model, () => []) });
      expect(model.steps[nothing.scenarios[0]?.steps[0]?.step as string]?.node).toBe("shop");
    });
  });
});

describe("planProject: a model with no definitions", () => {
  it("lists the steps unchecked and says what it cannot know", () => {
    const model = build([], [{ uri: REFUND, scenarios: [[use("the service is up", 4)]] }], { definitions: false });
    const plan = planProject(model);
    expect(plan.definitions).toBe(false);
    expect(plan.scenarios[0]?.steps[0]).toMatchObject({ status: "unchecked", text: "the service is up" });
    expect(plan.unused).toEqual([]);
    expect(plan.diagnostics).toEqual([]);
    expect(plan.limits.join(" ")).toContain("without step definitions");
  });

  it("notes scenarios that carry no step text", () => {
    const model = resolveProject({
      root: "/work/project",
      config: config("scoped"),
      features: [{ uri: REFUND, name: "r", scenarios: [{ id: "s1", name: "a", line: 3, kind: "scenario" }] }],
      steps: STEPS,
      definitions: true,
    });
    const plan = planProject(model);
    expect(plan.scenarios[0]?.steps).toEqual([]);
    expect(plan.limits.join(" ")).toContain("no step text");
    expect(plan.unused).toEqual([]);
  });

  it("is a plain object that survives a JSON round trip", () => {
    const model = build(STEPS, [{ uri: REFUND, scenarios: [[use("the moon is full", 4)]] }]);
    const plan = planProject(model);
    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);
    expect(plan.schema).toBe("autometa.plan/v1");
    expect(plan.rev).toBe(model.rev);
  });
});

describe("planProject: compile errors", () => {
  it("states what is wrong without the echoed expression", () => {
    const model = build([step("the {drnk} is hot", "src/steps/a.ts"), step("unbalanced (paren", "src/steps/a.ts")], [
      { uri: "features/k.feature", scenarios: [[use("the tea is hot", 3)]] },
    ]);
    const plan = planProject(model, { live: liveWith(new ParameterTypeRegistry()) });
    const messages = plan.diagnostics.filter((entry) => entry.code === "AM2106").map((entry) => entry.message);
    expect(messages[0]).toContain("(Undefined parameter type 'drnk'. Please register a ParameterType for 'drnk' (column 5))");
    expect(messages[1]).toContain("(The '(' does not have a matching ')'.");
    expect(messages.join("")).not.toContain("^");
  });
});

describe("planProject: recorded bindings", () => {
  const idOf = (model: ProjectModel, expression: string): string =>
    Object.values(model.steps).find((entry) => entry.expression.source === expression)?.id as string;

  it("records the definition each step line binds to, by feature and line", () => {
    const model = build(STEPS, [
      { uri: REFUND, scenarios: [[use("the service is up", 4), use("a refund is requested", 5, "When")]] },
      { uri: CART, scenarios: [[use("the shopper pays", 4)]] },
    ]);
    const { bindings } = planProject(model);
    expect(bindings).toEqual({
      [REFUND]: {
        4: { step: idOf(model, "the service is up") },
        5: { step: idOf(model, "a refund is requested") },
      },
      [CART]: { 4: { step: idOf(model, "the shopper pays") } },
    });
  });

  it("records null for a step nothing defines and for one that is out of scope, and says which was out of scope", () => {
    const model = build(STEPS, [
      { uri: CART, scenarios: [[use("the moon is full", 4), use("an admin signs in", 5)]] },
    ]);
    const lines = planProject(model).bindings?.[CART];
    expect(lines?.[4]).toEqual({ step: null });
    // The run reports the step as the preflight did: the plan's own finding, code and text.
    expect(lines?.[5]).toEqual({
      step: null,
      outOfScope: {
        code: "AM2103",
        message:
          `"Given an admin signs in" (${CART}:5) is defined, but not where a feature on "shop/cart" can see it:\n` +
          '  - Given "an admin signs in" on "back-office" (src/groups/back-office/admin.ts:3)\n' +
          "Move the definition up to a node this feature's node is under, or put the feature under the node that defines it.",
      },
    });
    const finding = planProject(model).diagnostics.find((entry) => entry.code === "AM2103");
    expect((lines?.[5] as { outOfScope: { message: string } }).outOfScope.message).toBe(finding?.message);
  });

  it("records an out-of-scope row of an outline under its text, and the rows that bind or are undefined without one", () => {
    const model = build(
      [
        step("a coffee is in the cart", "src/groups/shop/cart/cart.ts"),
        step("a cocoa is in the cart", "src/groups/back-office/cocoa.ts"),
      ],
      [
        {
          uri: CART,
          scenarios: [
            [
              use("a <drink> is in the cart", 5, "Given", {
                expansions: ["a coffee is in the cart", "a cocoa is in the cart", "a mocha is in the cart"],
              }),
            ],
          ],
        },
      ]
    );
    const coffee = Object.values(model.steps).find((entry) => entry.expression.source === "a coffee is in the cart")?.id;
    const recorded = planProject(model).bindings?.[CART]?.[5] as {
      rows: Record<string, string | null>;
      outOfScope?: Record<string, { code: string; message: string }>;
    };
    expect(recorded.rows).toEqual({ "a coffee is in the cart": coffee, "a cocoa is in the cart": null, "a mocha is in the cart": null });
    expect(Object.keys(recorded.outOfScope ?? {})).toEqual(["a cocoa is in the cart"]);
    expect(recorded.outOfScope?.["a cocoa is in the cart"]?.code).toBe("AM2103");
    expect(recorded.outOfScope?.["a cocoa is in the cart"]?.message).toContain('"Given a cocoa is in the cart" (' + CART + ":5)");
  });

  it("records the first of two definitions that tie, which is the one a run takes", () => {
    const model = build(
      [step("a user is signed in", "src/steps/a.ts"), step("a user is signed in", "src/steps/b.ts")],
      [{ uri: "features/k.feature", scenarios: [[use("a user is signed in", 4)]] }],
      { selection: undefined }
    );
    const [first] = Object.values(model.steps);
    expect(planProject(model).bindings?.["features/k.feature"]?.[4]).toEqual({ step: first?.id });
  });

  it("records the specific node's definition where a broader one also matches", () => {
    const model = build(
      [step("a user is signed in", "src/steps/root.ts"), step("a user is signed in", "src/groups/back-office/admin.ts")],
      [{ uri: "src/groups/back-office/login.feature", scenarios: [[use("a user is signed in", 4)]] }]
    );
    const winner = Object.values(model.steps).find((entry) => entry.node === "back-office")?.id;
    expect(planProject(model).bindings?.["src/groups/back-office/login.feature"]?.[4]).toEqual({ step: winner });
  });

  it("records one binding for an outline step whose rows all bind alike, and one per text when they differ", () => {
    const model = build(
      [step("a {word} is in the cart", "src/steps/cart.ts"), step("a tea is in the cart", "src/groups/back-office/tea.ts")],
      [
        {
          uri: REFUND,
          scenarios: [
            [use("a <drink> is in the cart", 5, "Given", { expansions: ["a coffee is in the cart", "a cocoa is in the cart"] })],
            [use("a <drink> is in the cart", 6, "Given", { expansions: ["a coffee is in the cart", "a tea is in the cart"] })],
          ],
        },
      ]
    );
    const word = idOf(model, "a {word} is in the cart");
    const tea = idOf(model, "a tea is in the cart");
    const lines = planProject(model).bindings?.[REFUND];
    expect(lines?.[5]).toEqual({ step: word });
    expect(lines?.[6]).toEqual({ rows: { "a coffee is in the cart": word, "a tea is in the cart": tea } });
  });

  it("records nothing for an outline step whose rows were only sampled, because the sample cannot stand for the rest", () => {
    const model = build(
      [step("a {word} is in the cart", "src/steps/cart.ts")],
      [
        {
          uri: REFUND,
          scenarios: [
            [use("a <drink> is in the cart", 5, "Given", { expansions: ["a coffee is in the cart", "a cocoa is in the cart"], expansionsTruncated: true })],
          ],
        },
      ]
    );
    expect(planProject(model).bindings?.[REFUND]).toEqual({ 5: { unrecorded: true } });
  });

  it("covers the whole project, not only the selected scenarios", () => {
    const model = build(
      STEPS,
      [
        { uri: REFUND, scenarios: [[use("the service is up", 4)]] },
        { uri: CART, scenarios: [[use("the shopper pays", 4)]] },
      ],
      { selection: { groups: ["shop"] } }
    );
    const plan = planProject(model);
    expect(plan.scenarios.map((scenario) => scenario.uri)).toEqual([CART]);
    expect(Object.keys(plan.bindings ?? {}).sort()).toEqual([CART, REFUND].sort());
  });

  it("is left out when the model has no definitions or a scenario has no step text", () => {
    const staticModel = build(STEPS, [{ uri: REFUND, scenarios: [[use("the service is up", 4)]] }], { definitions: false });
    expect(planProject(staticModel).bindings).toBeUndefined();

    const noText = resolveProject({
      root: "/work/project",
      config: config("scoped"),
      features: [{ uri: REFUND, name: REFUND, scenarios: [{ id: "s1", name: "no steps listed", line: 3, kind: "scenario" as const }] }],
      steps: STEPS,
      definitions: true,
    });
    expect(planProject(noText).bindings).toBeUndefined();
  });
});

describe("planProject: an outline whose Examples blocks the selection only partly keeps", () => {
  // Block 0 is `@smoke` and gives a small coffee; block 1 is `@wip` and gives a large one, which nothing defines.
  const rows = (): ScenarioStep =>
    use("a <size> coffee", 3, "Given", { expansions: ["a small coffee", "a large coffee"], expansionBlocks: [[0], [1]] });

  /** The model with its one outline marked as the tag expression would: only the listed blocks run. */
  const kept = (model: ProjectModel, blocks?: readonly number[]): ProjectModel => ({
    ...model,
    features: model.features.map((feature) => ({
      ...feature,
      scenarios: feature.scenarios.map((scenario) => ({ ...scenario, ...(blocks ? { keptBlocks: blocks } : {}) })),
    })),
  });

  const idOf = (model: ProjectModel, expression: string): string =>
    Object.values(model.steps).find((entry) => entry.expression.source === expression)?.id as string;

  const smoke = (extra: StepInput[] = []) =>
    kept(
      build([step("a small coffee", "src/steps/a.ts"), ...extra], [{ uri: "features/k.feature", scenarios: [[rows()]] }]),
      [0]
    );

  it("reports nothing for a row of a block it does not keep", () => {
    const plan = planProject(smoke());
    expect(plan.scenarios[0]?.steps[0]).toMatchObject({ status: "bound" });
    expect(plan.diagnostics.filter((entry) => entry.severity !== "info")).toEqual([]);
  });

  it("reports the row when its block is kept", () => {
    const plan = planProject(kept(smoke(), [0, 1]));
    expect(plan.scenarios[0]?.steps[0]).toMatchObject({ status: "undefined", example: "a large coffee" });
    expect(plan.diagnostics.map((entry) => entry.code)).toContain("AM2101");
  });

  it("is unchanged when no block is excluded", () => {
    const model = build([step("a small coffee", "src/steps/a.ts")], [{ uri: "features/k.feature", scenarios: [[rows()]] }]);
    expect(planProject(model).scenarios[0]?.steps[0]).toMatchObject({ status: "undefined" });
  });

  it("still counts the definitions of every row as used, so a step only an excluded row uses is not unused", () => {
    const model = smoke([step("a large coffee", "src/steps/b.ts")]);
    const plan = planProject(model);
    expect(plan.unused).toEqual([]);
    // The run executes one definition: only the kept row's counts as used by the scenario.
    const small = idOf(model, "a small coffee");
    const large = idOf(model, "a large coffee");
    expect(plan.usage[small]).toEqual({ uses: 1, blocked: 0 });
    expect(plan.usage[large]).toBeUndefined();
  });

  it("names the skipped rows beside the recorded ones when the kept rows bind differently", () => {
    const model = kept(
      build(
        [step("a small coffee", "src/groups/back-office/a.ts"), step("a {word} coffee", "src/steps/b.ts")],
        [
          {
            uri: REFUND,
            scenarios: [
              [
                use("a <size> coffee", 3, "Given", {
                  expansions: ["a small coffee", "a large coffee", "a huge coffee"],
                  expansionBlocks: [[0], [0], [1]],
                }),
              ],
            ],
          },
        ]
      ),
      [0]
    );
    const small = idOf(model, "a small coffee");
    const word = idOf(model, "a {word} coffee");
    expect(planProject(model).bindings?.[REFUND]?.[3]).toEqual({
      rows: { "a small coffee": small, "a large coffee": word },
      skipped: ["a huge coffee"],
    });
  });

  it("records every row of a scenario the selection does not run, as before", () => {
    const model = kept(
      build([step("a small coffee", "src/steps/a.ts")], [{ uri: "features/k.feature", scenarios: [[rows()]] }], {
        selection: { tags: "@nothing" },
      }),
      [0]
    );
    const small = idOf(model, "a small coffee");
    expect(planProject(model).bindings?.["features/k.feature"]?.[3]).toEqual({ rows: { "a small coffee": small, "a large coffee": null } });
  });

  it("says nothing can be said when the sample holds none of the kept blocks' rows", () => {
    const model = kept(
      build([step("a small coffee", "src/steps/a.ts")], [{ uri: "features/k.feature", scenarios: [[rows()]] }]),
      [2]
    );
    const plan = planProject(model);
    expect(plan.scenarios[0]?.steps[0]?.status).toBe("unchecked");
    expect(plan.bindings?.["features/k.feature"]).toEqual({ 3: { unrecorded: true } });
  });
});

describe("planProject: blocks that hold nothing to run (AM2113)", () => {
  const withEmpty = (
    emptyBlocks: NonNullable<ProjectInput["features"][number]["emptyBlocks"]> | undefined,
    selection?: Parameters<typeof resolveProject>[1]
  ): ProjectModel =>
    resolveProject(
      {
        root: "/work/project",
        config: config("scoped"),
        features: [
          {
            uri: "features/empty.feature",
            name: "Empty",
            scenarios: [],
            ...(emptyBlocks !== undefined ? { emptyBlocks } : {}),
          },
          { uri: "features/other.feature", name: "Other", scenarios: [], ...(emptyBlocks !== undefined ? { emptyBlocks } : {}) },
        ],
        steps: [],
        definitions: true,
      },
      selection
    );

  const findings = (model: ProjectModel) => planProject(model).diagnostics.filter((entry) => entry.code === "AM2113");

  it.each([
    ["scenario", "Drafted", `Scenario "Drafted" has no steps, so it is skipped.`],
    ["outline", "Drafted rows", `Scenario Outline "Drafted rows" has no steps, so its examples are skipped.`],
    ["examples", "Drafted rows", `Scenario Outline "Drafted rows" has no example rows, so it runs nothing.`],
    ["rule", "A rule", `Rule "A rule" has no scenarios.`],
    ["feature", "Empty", `Feature "Empty" has no scenarios. Vitest and Jest fail a test file that has no tests.`],
    ["background", "", "Background has no steps."],
  ] as const)("warns about a %s that holds nothing to run, with its text, file and line (AM2113)", (kind, name, message) => {
    const model = withEmpty([{ kind, name, line: 7 }], { paths: ["features/empty.feature"] });
    expect(findings(model)).toEqual([
      expect.objectContaining({ code: "AM2113", severity: "warning", message, uri: "features/empty.feature", line: 7 }),
    ]);
  });

  it("gives one finding per block, in the order of the feature's lines", () => {
    const model = withEmpty([
      { kind: "background", name: "", line: 2 },
      { kind: "scenario", name: "Drafted", line: 5 },
      { kind: "rule", name: "A rule", line: 9 },
    ], { paths: ["features/empty.feature"] });
    expect(findings(model).map((entry) => entry.line)).toEqual([2, 5, 9]);
  });

  it("gives no finding for a feature loaded without its text", () => {
    expect(findings(withEmpty(undefined))).toEqual([]);
  });

  it("gives findings only for the features the selection keeps", () => {
    const model = withEmpty([{ kind: "scenario", name: "Drafted", line: 5 }], { paths: ["features/other.feature"] });
    expect(findings(model).map((entry) => entry.uri)).toEqual(["features/other.feature"]);
  });
});
