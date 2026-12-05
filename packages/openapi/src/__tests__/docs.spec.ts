import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { SpecError, formatDiagnostic, loadSpec, schemaFor } from "../index";
import { checkGenerated, driftDiagnostics, generateOpenapi, writeGenerated } from "../generate";

import { compileProblems, fixture, readText, useTempFiles } from "./helpers";

const docsDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../documentation/website/docs");
const guide = readText(join(docsDir, "getting-started/openapi.md"));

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
    expect(blockAfter(guide, '```yaml title="specs/cafe.yaml"')).toBe(readText(fixture("docs/cafe.yaml")));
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
    expect(blockAfter(guide, '```yaml title="specs/cafe-broken.yaml"')).toBe(readText(fixture("docs/cafe-broken.yaml")));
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

describe("the generation section of the guide is the real thing", () => {
  const OUT = "src/generated/openapi/cafe";

  /** A folder laid out as the guide says: the spec at `specs/cafe.yaml`, the code generated under `src/generated`. */
  const project = (): { dir: string; files: ReturnType<typeof generateOpenapi> } => {
    const dir = write({});
    mkdirSync(join(dir, "specs"));
    copyFileSync(fixture("docs/cafe.yaml"), join(dir, "specs/cafe.yaml"));
    return { dir, files: generateOpenapi(loadSpec("specs/cafe.yaml", { cwd: dir }), { root: dir }) };
  };

  it("lists the files the script writes", () => {
    const { dir, files } = project();
    expect(writeGenerated(files, join(dir, OUT)).written.join("\n") + "\n").toBe(blockAfter(guide, "```text\nindex.ts"));
  });

  it("shows excerpts of the generated types", () => {
    const { files } = project();
    const types = files.find((file) => file.path === "types.ts")?.content ?? "";
    const excerpts = [
      blockAfter(guide, "```ts\n/** #/components/schemas/MenuItem */"),
      blockAfter(guide, "```ts\n/** Query parameters of listMenu"),
    ];
    for (const excerpt of excerpts) expect(types).toContain(excerpt);
    expect(excerpts[0]).toContain("size?: \"small\" | \"large\" | null;");
  });

  it("compiles every script and example, and the wrong payment does not", () => {
    const { dir, files } = project();
    writeGenerated(files, join(dir, OUT));
    const scripts: Record<string, string> = {
      "generate-openapi.ts": blockAfter(guide, '```ts title="generate-openapi.ts"'),
      "check-openapi.ts": blockAfter(guide, '```ts title="check-openapi.ts"'),
      "src/orders.ts": blockAfter(guide, '```ts title="src/orders.ts"'),
      "src/check-order.ts": blockAfter(guide, '```ts title="check-order.ts"'),
    };
    const paths = Object.entries(scripts).map(([name, text]) => {
      const path = join(dir, name);
      writeFileSync(path, text);
      return path;
    });
    // The generated files import `@autometa/openapi`; they are checked too, as the guide's code depends on them.
    const generated = files.map((file) => join(dir, OUT, file.path));
    expect(compileProblems([...paths, ...generated])).toEqual([]);

    const orders = join(dir, "src/orders.ts");
    writeFileSync(orders, scripts["src/orders.ts"]?.replace('kind: "card"', 'kind: "cash"') ?? "");
    expect(compileProblems([orders, ...generated])).toHaveLength(1);
  });

  it("shows what checking a bad order says", () => {
    const { files } = project();
    const spec = loadSpec(fixture("docs/cafe.yaml"));
    expect(files.length).toBe(4);
    const result = schemaFor(spec, "#/components/schemas/Order")["~standard"].validate({
      id: "7",
      status: "lost",
      lines: [{ itemId: "latte", quantity: "2" }],
    });
    const lines = (result.issues ?? []).map((issue) => `${issue.path?.join(".")}: ${issue.message}`);
    expect(`${lines.join("\n")}\n`).toBe(blockAfter(guide, "```text\nid: must be a valid uuid"));
  });

  it("shows what the drift check prints after the spec changes", () => {
    const { dir, files } = project();
    writeGenerated(files, join(dir, OUT));
    writeFileSync(join(dir, "specs/cafe.yaml"), readFileSync(join(dir, "specs/cafe.yaml"), "utf8").replace("priceCents", "price"));
    const changed = generateOpenapi(loadSpec("specs/cafe.yaml", { cwd: dir }), { root: dir });
    const drift = checkGenerated(changed, join(dir, OUT));
    expect(drift.clean).toBe(false);
    const printed = driftDiagnostics(drift, join(dir, OUT)).map((finding) => formatDiagnostic(finding, { cwd: dir }));
    expect(`${printed.join("\n")}\n`).toBe(blockAfter(guide, "```text\nAM4410 src/generated"));
  });
});
