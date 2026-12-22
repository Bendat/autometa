import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { SpecError, loadSpec, schemaFor } from "../index";
import { formatRunDiagnostics, runGenerateOpenapi } from "../runner";

import { compileProblems, fixture, readText, useTempFiles } from "./helpers";

import { COMPILE_TIMEOUT_MS } from "../../../../shared-configs/test-timeouts";

// Some cases compile the examples synchronously. Vitest 4 counts that against the test's timeout, and under coverage on CI
// it passes 5 s.
vi.setConfig({ testTimeout: 60_000 });

const docsDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../documentation/website/docs");
const guide = readText(join(docsDir, "how-to/http-and-apis/openapi.md"));
const reference = readText(join(docsDir, "reference/api/openapi.md"));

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
  it("shows the fixture spec", async () => {
    expect(blockAfter(guide, '```yaml title="specs/cafe.yaml"')).toBe(readText(fixture("docs/cafe.yaml")));
  });

  it("shows the output of the load example", async () => {
    const spec = await loadSpec(fixture("docs/cafe.yaml"), { name: "cafe" });
    const lines = [`${spec.name} ${spec.declaredVersion} ${spec.document.openapi}`];
    for (const operation of spec.operations) {
      const statuses = operation.responses.map((response) => response.status).join(" ");
      lines.push(`${operation.id.padEnd(12)} ${operation.method.padEnd(5)} ${operation.path.padEnd(18)} ${statuses}`);
    }
    expect(blockAfter(guide, "```text\ncafe 3.0.3")).toBe(`${lines.join("\n")}\n`);
    expect(blockAfter(guide, '```ts title="read-spec.ts"')).toContain("loadSpec");
  });

  it("shows what operation lookups and the upgrade give", async () => {
    const spec = await loadSpec(fixture("docs/cafe.yaml"));
    expect(spec.operation("getOrder").parameters.map((p) => `${p.in}:${p.name}`)).toEqual(["path:orderId"]);
    expect(guide).toContain("// [ 'path:orderId' ]");
    expect(() => spec.operation("getOrders")).toThrow('AM4414 No operation "getOrders" in cafe. Did you mean getOrder?');
    expect(guide).toContain('// AM4414 No operation "getOrders" in cafe. Did you mean getOrder?');
    const schemas = spec.document.components as { schemas: { MenuItem: { properties: { size: unknown } } } };
    expect(`${JSON.stringify(schemas.schemas.MenuItem.properties.size)}\n`).toBe(blockAfter(guide, "```text\n{\"type\""));
  });

  it("shows the broken spec and its three problems", async () => {
    expect(blockAfter(guide, '```yaml title="specs/cafe-broken.yaml"')).toBe(readText(fixture("docs/cafe-broken.yaml")));
    const dir = write({});
    mkdirSync(join(dir, "specs"));
    copyFileSync(fixture("docs/cafe-broken.yaml"), join(dir, "specs/cafe-broken.yaml"));
    try {
      await loadSpec("specs/cafe-broken.yaml", { cwd: dir });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(SpecError);
      expect(`${(error as Error).message}\n`).toBe(blockAfter(guide, "```text\n3 problems"));
    }
  });
});

describe("the generation section of the guide is the real thing", () => {
  const SPECS = { cafe: { source: "specs/cafe.yaml" } };

  /** A folder laid out as the guide says: the spec at `specs/cafe.yaml`, generated with the runner behind the command. */
  const project = (): string => {
    const dir = write({});
    mkdirSync(join(dir, "specs"));
    copyFileSync(fixture("docs/cafe.yaml"), join(dir, "specs/cafe.yaml"));
    return dir;
  };

  it("shows what the command prints, the first time and the second", async () => {
    const dir = project();
    const first = await runGenerateOpenapi({ root: dir, specs: SPECS });
    expect(`${first.lines.join("\n")}\n`).toBe(blockAfter(guide, "```text\ncafe: specs/cafe.yaml"));
    expect((await runGenerateOpenapi({ root: dir, specs: SPECS })).lines).toEqual([
      "cafe: specs/cafe.yaml -> src/generated/openapi/cafe: 4 unchanged",
    ]);
    expect(guide).toContain("(`4 unchanged`)");
  });

  it("shows excerpts of the generated types", async () => {
    const dir = project();
    await runGenerateOpenapi({ root: dir, specs: SPECS });
    const types = readFileSync(join(dir, "src/generated/openapi/cafe/types.ts"), "utf8");
    const excerpts = [
      blockAfter(guide, "```ts\n/** #/components/schemas/MenuItem */"),
      blockAfter(guide, "```ts\n/** Query parameters of listMenu"),
    ];
    for (const excerpt of excerpts) expect(types).toContain(excerpt);
    expect(excerpts[0]).toContain("size?: \"small\" | \"large\" | null;");
  });

  it("compiles every example, and the wrong payment does not", async () => {
    const dir = project();
    await runGenerateOpenapi({ root: dir, specs: SPECS });
    mkdirSync(join(dir, "src"), { recursive: true });
    const scripts: Record<string, string> = {
      "src/orders.ts": blockAfter(guide, '```ts title="src/orders.ts"'),
      "src/check-order.ts": blockAfter(guide, '```ts title="check-order.ts"'),
      "src/alias.ts": `${blockAfter(guide, '```ts\nimport type { Order } from "#openapi/cafe";')}\nexport type Same = Order;\n`,
    };
    const paths = Object.entries(scripts).map(([name, text]) => {
      const path = join(dir, name);
      writeFileSync(path, text);
      return path;
    });
    // The generated files import `@autometa/autometa/openapi` (the helper maps it to this package's source); they are checked too, as the guide's code depends on them.
    const generated = readdirSync(join(dir, "src/generated/openapi/cafe")).map((name) => join(dir, "src/generated/openapi/cafe", name));
    const alias = JSON.parse(blockAfter(guide, '```json title="tsconfig.json"')) as {
      compilerOptions: { paths: Record<string, string[]> };
    };

    expect(compileProblems([...paths, ...generated], { baseUrl: dir, paths: alias.compilerOptions.paths })).toEqual([]);

    const orders = join(dir, "src/orders.ts");
    writeFileSync(orders, scripts["src/orders.ts"]?.replace('kind: "card"', 'kind: "cash"') ?? "");
    expect(compileProblems([orders, ...generated])).toHaveLength(1);
  }, COMPILE_TIMEOUT_MS);

  it("shows what checking a bad order says", async () => {
    const spec = await loadSpec(fixture("docs/cafe.yaml"));
    const result = schemaFor(spec, "#/components/schemas/Order")["~standard"].validate({
      id: "7",
      status: "lost",
      lines: [{ itemId: "latte", quantity: "2" }],
    });
    const lines = (result.issues ?? []).map((issue) => `${issue.path?.join(".")}: ${issue.message}`);
    expect(`${lines.join("\n")}\n`).toBe(blockAfter(guide, "```text\nid: must be a valid uuid"));
  });

  it("shows what --check prints when the files are current, and after the spec changes", async () => {
    const dir = project();
    await runGenerateOpenapi({ root: dir, specs: SPECS });
    const clean = await runGenerateOpenapi({ root: dir, specs: SPECS, check: true });
    expect(clean.exitCode).toBe(0);
    expect(`${clean.lines.join("\n")}\n`).toBe(blockAfter(guide, "```text\ncafe: src/generated/openapi/cafe is up to date"));

    writeFileSync(join(dir, "specs/cafe.yaml"), readFileSync(join(dir, "specs/cafe.yaml"), "utf8").replace("priceCents", "price"));
    const stale = await runGenerateOpenapi({ root: dir, specs: SPECS, check: true });
    expect(stale.exitCode).toBe(1);
    expect(`${formatRunDiagnostics(stale, dir).join("\n")}\n`).toBe(blockAfter(guide, "```text\nAM4410 src/generated"));
  });
});

describe("the reference's runner example is the real thing", () => {
  it("compiles, and prints what it says it prints", async () => {
    const dir = write({});
    const file = join(dir, "run.ts");
    writeFileSync(file, blockAfter(reference, "```ts\nimport { formatRunDiagnostics, runGenerateOpenapi }"));
    expect(compileProblems([file])).toEqual([]);

    mkdirSync(join(dir, "specs"));
    copyFileSync(fixture("docs/cafe.yaml"), join(dir, "specs/cafe.yaml"));
    const specs = { cafe: { source: "specs/cafe.yaml" } };
    await runGenerateOpenapi({ root: dir, specs });
    expect((await runGenerateOpenapi({ root: dir, specs, check: true })).lines).toEqual(["cafe: src/generated/openapi/cafe is up to date"]);
    expect(reference).toContain("// cafe: src/generated/openapi/cafe is up to date");
  });
});
