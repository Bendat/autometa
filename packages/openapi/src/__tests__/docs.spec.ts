import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { SpecError, loadSpec } from "../index";

import { fixture, useTempFiles } from "./helpers";

const docsDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../documentation/website/docs");
const guide = readFileSync(join(docsDir, "getting-started/openapi.md"), "utf8");

/** The text of the fenced block that follows `marker`, whose fence is ```` ```lang title="..." ````. */
const blockAfter = (text: string, marker: string): string => {
  const start = text.indexOf(marker);
  if (start === -1) throw new Error(`marker not found: ${marker}`);
  const open = text.indexOf("\n", start) + 1;
  const close = text.indexOf("\n```", open);
  return text.slice(open, close + 1);
};

const write = useTempFiles();

describe("the guide's examples are the real thing", () => {
  it("shows the fixture spec", () => {
    expect(blockAfter(guide, '```yaml title="specs/cafe.yaml"')).toBe(readFileSync(fixture("docs/cafe.yaml"), "utf8"));
  });

  it("shows the output of the load example", () => {
    const spec = loadSpec(fixture("docs/cafe.yaml"), { name: "cafe" });
    const lines = [`${spec.name} ${spec.declaredVersion} ${spec.document.openapi}`];
    for (const operation of spec.operations) {
      const statuses = operation.responses.map((response) => response.status).join(" ");
      lines.push(`${operation.id.padEnd(12)} ${operation.method.padEnd(5)} ${operation.path.padEnd(18)} ${statuses}`);
    }
    expect(blockAfter(guide, "```text\ncafe 3.0.3")).toBe(`${lines.join("\n")}\n`);
    expect(blockAfter(guide, '```ts title="read-spec.ts"')).toContain("loadSpec");
  });

  it("shows what operation lookups and the upgrade give", () => {
    const spec = loadSpec(fixture("docs/cafe.yaml"));
    expect(spec.operation("getOrder").parameters.map((p) => `${p.in}:${p.name}`)).toEqual(["path:orderId"]);
    expect(guide).toContain("// [ 'path:orderId' ]");
    expect(() => spec.operation("getOrders")).toThrow('AM4414 No operation "getOrders" in cafe. Did you mean getOrder?');
    expect(guide).toContain('// AM4414 No operation "getOrders" in cafe. Did you mean getOrder?');
    const schemas = spec.document.components as { schemas: { MenuItem: { properties: { size: unknown } } } };
    expect(`${JSON.stringify(schemas.schemas.MenuItem.properties.size)}\n`).toBe(blockAfter(guide, "```text\n{\"type\""));
  });

  it("shows the broken spec and its three problems", () => {
    expect(blockAfter(guide, '```yaml title="specs/cafe-broken.yaml"')).toBe(readFileSync(fixture("docs/cafe-broken.yaml"), "utf8"));
    const dir = write({});
    mkdirSync(join(dir, "specs"));
    copyFileSync(fixture("docs/cafe-broken.yaml"), join(dir, "specs/cafe-broken.yaml"));
    try {
      loadSpec("specs/cafe-broken.yaml", { cwd: dir });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(SpecError);
      expect(`${(error as Error).message}\n`).toBe(blockAfter(guide, "```text\n3 problems"));
    }
  });
});
