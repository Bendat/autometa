import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import * as openapi from "../index";
import { generateOpenapi, type GeneratedFile } from "../generate";
import { loadSpec } from "../index";

import { compileProblems, fixturesDir } from "./helpers";

import { COMPILE_TIMEOUT_MS } from "../../../../shared-configs/test-timeouts";

const goldenDir = resolve(dirname(fileURLToPath(import.meta.url)), "golden");

const CASES = [
  { dir: "cafe-3.0", name: "cafe", file: "cafe-3.0.yaml" },
  { dir: "cafe-3.1", name: "cafe", file: "cafe-3.1.yaml" },
  { dir: "library", name: "library", file: "generate/library.yaml" },
] as const;

const generate = async (file: string, name: string): Promise<GeneratedFile[]> =>
  generateOpenapi(await loadSpec(join(fixturesDir, file), { name, cwd: fixturesDir }), { root: fixturesDir });

const byPath = (files: readonly GeneratedFile[], path: string): string => {
  const found = files.find((entry) => entry.path === path);
  if (!found) throw new Error(`no ${path}`);
  return found.content;
};

/** Run `vitest -u` to rewrite the golden files after a change to the generator you meant to make. */
describe("generated files match the golden files", () => {
  for (const { dir, name, file } of CASES) {
    for (const path of ["index.ts", "schemas.ts", "spec.ts", "types.ts"]) {
      it(`${dir}/${path}`, async () => {
        await expect(byPath(await generate(file, name), path)).toMatchFileSnapshot(join(goldenDir, dir, `${path}.golden`));
      });
    }
  }
});

const types30 = byPath(await generate("cafe-3.0.yaml", "cafe"), "types.ts");
const types31 = byPath(await generate("cafe-3.1.yaml", "cafe"), "types.ts");

describe("what the types say", () => {

  it("reads nullable the same way in 3.0 and 3.1", async () => {
    for (const types of [types30, types31]) {
      expect(types).toContain("note?: string | null;");
      expect(types).toContain('size?: "small" | "large" | null;');
      expect(types).toContain("discount?: Money | null;");
    }
  });

  it("writes one type per union member, and follows a cycle by name", async () => {
    for (const types of [types30, types31]) {
      expect(types).toContain("export type Payment = CardPayment | VoucherPayment;");
      expect(types).toContain("contact?: EmailContact | PhoneContact;");
      expect(types).toContain("replacedBy?: Order;");
      expect(types).toContain("children?: MenuCategory[];");
    }
  });

  it("splits parameters by where they are", async () => {
    expect(types31).toMatch(/export type GetOrderPathParams = \{\n {2}orderId: string;\n\};/);
    expect(types31).toMatch(/export type GetOrderQueryParams = \{\n {2}expand\?: \("customer" \| "payment"\)\[\];\n\};/);
    expect(types31).toMatch(/export type GetOrderHeaderParams = \{[^}]*"x-request-id"\?: string;/);
  });

  it("types a 3.1 tuple", async () => {
    expect(types31).toContain("pickupWindow?: [string, string];");
  });

  it("does not repeat a component under the operation's name", async () => {
    expect(types31.match(/export type CreateOrderRequest\b/g)).toHaveLength(1);
    expect(types31).not.toContain("CreateOrderRequest2");
  });

  it("renames what would shadow the language or another type", async () => {
    const library = byPath(await generate("generate/library.yaml", "library"), "types.ts");
    expect(library).toContain("export type ErrorType = {");
    expect(library).toContain("export type RecordType = {");
    expect(library).toContain("export type TypesType =");
    expect(library).toContain("export type Book2 = {");
    expect(library).toContain("parent?: Book2;");
  });
});

/** Code a person would write against the generated files: it must compile, and the `@ts-expect-error` lines must fail. */
const USAGE = `
import type { OpenApiSchema } from "@autometa/openapi";
import { cafeSpec, schemas, type CreateOrderRequest, type GetOrderQueryParams, type ListMenuResponse, type Order } from "./index";

const order: Order = {
  id: "1",
  status: "placed",
  lines: [{ itemId: "latte", quantity: 1 }],
  total: { amount: 450, currency: "EUR" },
  discount: null,
  contact: { email: "a@example.com" },
};
// @ts-expect-error "lost" is not a status
const lost: Order = { ...order, status: "lost" };
// @ts-expect-error a payment is a card or a voucher
const payment: CreateOrderRequest = { lines: [], payment: { kind: "cash" } };
const query: GetOrderQueryParams = { expand: ["customer"] };
// @ts-expect-error only customer and payment can be expanded
const expanded: GetOrderQueryParams = { expand: ["menu"] };
const menu: ListMenuResponse = [];
const schema: OpenApiSchema<Order> = schemas.Order;
const id: "createOrder" = cafeSpec.ids.createOrder;
export { order, lost, payment, query, expanded, menu, schema, id };
`;

/**
 * The goldens are what `generateOpenapi` writes with no options: code that imports from
 * `@autometa/openapi`, for a project that installs that package. `autometa generate openapi` ships in
 * `@autometa/autometa` and passes `runtimeImport: "@autometa/autometa/openapi"`, the one package
 * its project is sure to have.
 */
describe("generated code's imports", () => {
  const nonSibling = async (runtimeImport?: string): Promise<string[]> => {
    const specifiers = new Set<string>();
    for (const { name, file } of CASES) {
      const spec = await loadSpec(join(fixturesDir, file), { name, cwd: fixturesDir });
      for (const entry of generateOpenapi(spec, { root: fixturesDir, ...(runtimeImport ? { runtimeImport } : {}) })) {
        for (const match of entry.content.matchAll(/\bfrom\s+"([^"]+)"/g)) specifiers.add(match[1] as string);
      }
    }
    return [...specifiers].filter((specifier) => !specifier.startsWith("./"));
  };

  it("name only sibling files and @autometa/openapi when no source is given", async () => {
    expect(await nonSibling()).toEqual(["@autometa/openapi"]);
  });

  it("name only sibling files and the source `runtimeImport` gives", async () => {
    expect(await nonSibling("@autometa/autometa/openapi")).toEqual(["@autometa/autometa/openapi"]);
  });
});

/** Compiles the generated code of every case together, with the package's own source standing in for `@autometa/openapi`. */
describe("generated code", () => {
  it("compiles in strict mode", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openapi-generated-"));
    try {
      const roots: string[] = [];
      for (const { dir: caseDir, name, file } of CASES) {
        for (const entry of await generate(file, name)) {
          const path = join(dir, caseDir, entry.path);
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, entry.content);
          roots.push(path);
        }
      }
      const usage = join(dir, "cafe-3.1", "usage.ts");
      writeFileSync(usage, USAGE);
      roots.push(usage);
      const problems = compileProblems(roots);
      expect(problems).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, COMPILE_TIMEOUT_MS);

  it("builds the same spec and working schemas when it runs", async () => {
    const loaded = await loadSpec(join(fixturesDir, "cafe-3.1.yaml"), { name: "cafe", cwd: fixturesDir });
    const files = generateOpenapi(loaded, { root: fixturesDir });
    const modules: Record<string, Record<string, unknown>> = { "@autometa/openapi": { ...openapi } };
    const run = (path: string, id: string): Record<string, unknown> => {
      const { outputText } = ts.transpileModule(byPath(files, path), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
      });
      const exports: Record<string, unknown> = {};
      new Function("require", "exports", outputText)((request: string) => modules[request], exports);
      modules[id] = exports;
      return exports;
    };
    run("spec.ts", "./spec");
    const index = run("schemas.ts", "./schemas");

    const spec = modules["./spec"]?.cafeSpec as openapi.SpecHandle;
    expect(spec.hash).toBe(loaded.hash);
    expect(spec.document).toEqual(loaded.document);
    expect(spec.operations.map((operation) => operation.id)).toEqual(loaded.operations.map((operation) => operation.id));
    expect(spec.ids).toEqual(Object.fromEntries(loaded.operations.map((operation) => [operation.id, operation.id])));
    expect((modules["./spec"]?.cafeOperations as Record<string, { method: string }>).createOrder?.method).toBe("POST");

    const order = index.Order as openapi.OpenApiSchema;
    expect(order["~standard"].validate({ id: "x" })).toMatchObject({ issues: expect.any(Array) });
    expect((index.CreateOrderResponse201 as openapi.OpenApiSchema).pointer).toBe("#/components/schemas/Order");
  });
});
