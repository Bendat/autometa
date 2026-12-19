import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { DiagnosticError } from "@autometa/errors";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineConfig } from "../config";

const FEATURE = "Feature: F\n  Scenario: S\n    Given a step\n";

const write = (root: string, files: Readonly<Record<string, string>>): void => {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
};

const configWith = (modules: Record<string, unknown>) =>
  defineConfig({
    default: {
      runner: "vitest" as const,
      roots: { features: ["src/groups"], steps: ["src/groups/**/node.ts"] },
      modules: modules as never,
    },
  });

const caught = (run: () => unknown): DiagnosticError => {
  try {
    run();
  } catch (error) {
    return error as DiagnosticError;
  }
  throw new Error("expected the call to throw");
};

describe("display titles for groups and modules (D-183)", () => {
  let dir = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-titles-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("takes the title of a written group and of a written module, and keeps the name as the id", () => {
    const { config } = configWith({
      groups: {
        "pos-orders": {
          root: "src/groups/pos-orders",
          title: "POS Orders",
          modules: [{ name: "receipts", title: "Receipts" }, "pois"],
        },
      },
    }).resolve();

    expect(config.modules?.groups?.["pos-orders"]).toEqual({
      root: "src/groups/pos-orders",
      title: "POS Orders",
      modules: [{ name: "receipts", title: "Receipts" }, "pois"],
    });
    expect(config.modules?.titles).toEqual({ "pos-orders": "POS Orders", "pos-orders/receipts": "Receipts" });
  });

  it("titles a discovered group and module from modules.titles, with no guessing from the folder name", () => {
    write(dir, {
      "src/groups/pos-orders/receipts/receipts.feature": FEATURE,
      "src/groups/pos-orders/pos-orders.feature": FEATURE,
      "src/groups/orders/orders.feature": FEATURE,
    });

    const { config } = configWith({
      discover: "src/groups",
      titles: { "pos-orders": "POS Orders", "pos-orders/receipts": "Receipts" },
    }).resolve({ baseDir: dir });

    expect(config.modules?.groups?.["pos-orders"]?.root).toBe("src/groups/pos-orders");
    expect(config.modules?.titles).toEqual({ "pos-orders": "POS Orders", "pos-orders/receipts": "Receipts" });
  });

  it("lets a written title win over the same id in modules.titles", () => {
    const { config } = configWith({
      groups: { api: { root: "src/groups/api", title: "Public API", modules: [] } },
      titles: { api: "API" },
    }).resolve();

    expect(config.modules?.titles).toEqual({ api: "Public API" });
  });

  it("leaves modules.titles out of the resolved config when no title is written", () => {
    const { config } = configWith({
      groups: { api: { root: "src/groups/api", modules: ["orders"] } },
    }).resolve();

    expect(config.modules).not.toHaveProperty("titles");
  });

  it("names the key and the nearest real id when modules.titles names a group that does not exist (AM1026)", () => {
    write(dir, { "src/groups/pos-orders/pos-orders.feature": FEATURE });

    const error = caught(() =>
      configWith({ discover: "src/groups", titles: { "pos-ordres": "POS Orders" } }).resolve({ baseDir: dir })
    );

    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error.code).toBe("AM1026");
    expect(error.message).toContain('"pos-ordres"');
    expect(error.message).toContain('Did you mean "pos-orders"?');
  });

  it("names a module key that no group declares (AM1026), with no hint when nothing is close", () => {
    const error = caught(() =>
      configWith({
        groups: { api: { root: "src/groups/api", modules: ["orders"] } },
        titles: { "api/refunds-and-other-things-entirely": "Refunds" },
      }).resolve()
    );

    expect(error.code).toBe("AM1026");
    expect(error.message).toContain('"api/refunds-and-other-things-entirely"');
    expect(error.message).not.toContain("Did you mean");
  });

  it("rejects an empty title in the schema", () => {
    expect(() =>
      configWith({ groups: { api: { root: "src/groups/api", title: "", modules: [] } } }).resolve()
    ).toThrow();
  });
});
