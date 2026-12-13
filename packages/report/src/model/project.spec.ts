import { describe, expect, it } from "vitest";

import { fixtureRun } from "../__tests__/helpers.js";
import {
  applyProject,
  nodeForUri,
  projectFromList,
  within,
} from "./project.js";

describe("the project's structure", () => {
  it("reads groups, modules and submodules from `autometa list --json`", () => {
    const project = projectFromList({
      groups: [{ name: "api" }],
      modules: [
        { id: "api/orders", group: "api", module: "orders" },
        { id: "api/orders/refunds", group: "api", module: "orders/refunds" },
      ],
      features: [
        { path: "src/features/refund.feature", node: "api/orders/refunds" },
      ],
    });
    expect(project.nodes).toEqual([
      { id: "root", kind: "root", name: "root" },
      { id: "api", kind: "group", name: "api", parent: "root" },
      { id: "api/orders", kind: "module", name: "orders", parent: "api" },
      {
        id: "api/orders/refunds",
        kind: "module",
        name: "refunds",
        parent: "api/orders",
      },
    ]);
    expect(project.features).toEqual([
      { uri: "src/features/refund.feature", node: "api/orders/refunds" },
    ]);
  });

  it("puts a feature on the node the project says, else on the deepest folder that holds it, else the root", () => {
    const run = applyProject(fixtureRun("all-features.ndjson"), {
      nodes: [
        { id: "root", kind: "root", name: "root" },
        {
          id: "shop",
          kind: "group",
          name: "shop",
          parent: "root",
          dir: "features",
        },
      ],
      features: [{ uri: "features/judge.feature", node: "root" }],
    });
    const byUri = Object.fromEntries(
      run.features.map((feature) => [feature.uri, feature.node])
    );
    expect(byUri).toMatchObject({
      "features/orders.feature": "shop",
      "features/judge.feature": "root",
    });
  });

  it("finds the node of a folder", () => {
    const nodes = [
      { id: "api", kind: "group" as const, name: "api", dir: "src/api" },
      {
        id: "api/orders",
        kind: "module" as const,
        name: "orders",
        dir: "src/api/orders",
      },
    ];
    expect(nodeForUri("src/api/orders/x.feature", nodes)).toBe("api/orders");
    expect(nodeForUri("src/api/y.feature", nodes)).toBe("api");
    expect(nodeForUri("elsewhere/z.feature", nodes)).toBe("root");
  });

  it("knows what is under a node: ids are paths", () => {
    expect(within("api/orders", "api")).toBe(true);
    expect(within("api", "api")).toBe(true);
    expect(within("apis", "api")).toBe(false);
    expect(within(undefined, "api")).toBe(false);
    expect(within("api", "root")).toBe(true);
  });
});
