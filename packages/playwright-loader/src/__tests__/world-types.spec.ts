import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { COMPILE_TIMEOUT_MS } from "../../../../shared-configs/test-timeouts";

/**
 * D-192: `@autometa/playwright-loader/world` adds Playwright's four fixtures to a scenario's world, and only there. The
 * probe is compiled against this package's own `world` and the built types of the suite tree, as a suite's is.
 */

const here = dirname(fileURLToPath(import.meta.url));
const probe = join(here, "world-probe.tmp.ts").replace(/\\/gu, "/");

const diagnosticsOf = (source: string): string[] => {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: ["node"],
  };
  const host = ts.createCompilerHost(options);
  const read = host.readFile.bind(host);
  const exists = host.fileExists.bind(host);
  host.readFile = (file) => (file.replace(/\\/gu, "/") === probe ? source : read(file));
  host.fileExists = (file) => file.replace(/\\/gu, "/") === probe || exists(file);
  const program = ts.createProgram({ rootNames: [probe], options, host });
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
};

const USE = `
import { defineSuite, type WorldOf } from "@autometa/suite-tree";

export const root = defineSuite({
  playwright: ["page"],
  fixtures: ({ fixture }) => ({ home: fixture(({ page }) => ({ open: () => page.goto("/") })) }),
});

root.When("arrow", async ({ page, context, request, browserName }) => {
  await page.goto("/");
  await context.close();
  await request.get("/");
  const name: "chromium" | "firefox" | "webkit" = browserName;
  return name;
});
root.When("this", async function () {
  await this.page.goto("/");
});
root.Before(({ page }) => page.title());
export const title = (world: WorldOf<typeof root>): Promise<string> => world.page.title();
`;

describe("the world's Playwright types", () => {
  it("are there with the augmentation imported, for steps, hooks, `this` and scenario fixtures", () => {
    expect(diagnosticsOf(`import "../world";\n${USE}`)).toEqual([]);
  }, COMPILE_TIMEOUT_MS);

  it("are absent without it", () => {
    const messages = diagnosticsOf(USE);
    expect(messages.some((message) => message.includes("Property 'page' does not exist"))).toBe(true);
  }, COMPILE_TIMEOUT_MS);

  it("are not on a worker fixture's world", () => {
    const messages = diagnosticsOf(`import "../world";
import { defineSuite } from "@autometa/suite-tree";
defineSuite({ fixtures: ({ fixture }) => ({ home: fixture(({ page }) => page, { scope: "worker" }) }) });
`);
    expect(messages.some((message) => message.includes("Property 'page' does not exist"))).toBe(true);
  }, COMPILE_TIMEOUT_MS);
});
