import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AM3410, AM3411 } from "../errors.js";
import { PANEL_GLOBAL } from "./module.js";
import { readPanels } from "./bundle.js";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "autometa-panels-"));
  await mkdir(join(dir, "report"), { recursive: true });
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const write = async (name: string, text: string): Promise<string> => {
  const file = join(dir, name);
  await writeFile(file, text, "utf8");
  return file;
};

describe("readPanels", () => {
  it("bundles a TypeScript panel with what it imports into one script that evaluates to its exports", async () => {
    await write("report/titles.json", JSON.stringify({ owners: "Owners" }));
    await write("report/helper.ts", `export const twice = (n: number): number => n * 2;`);
    await write(
      "report/owners.panel.ts",
      `import titles from "./titles.json";
       import { twice } from "./helper";
       import type { PanelModule } from "@autometa/report";
       const panel: PanelModule = {
         apiVersion: 1,
         register(api) {
           api.registerPanel({ id: "owners", level: "run", title: titles.owners, render: () => String(twice(21)) });
         },
       };
       export default panel;`
    );
    const [panel] = await readPanels(["report/owners.panel.ts"], dir);
    expect(panel?.file).toBe("report/owners.panel.ts");
    const exports = runInNewContext(`${panel?.code}\n;${PANEL_GLOBAL};`, {}) as {
      default: { apiVersion: number; register(api: unknown): void };
    };
    expect(exports.default.apiVersion).toBe(1);
    const registered: { title: string; render(): string }[] = [];
    exports.default.register({ registerPanel: (definition: never) => registered.push(definition) });
    expect(registered[0]?.title).toBe("Owners");
    expect(registered[0]?.render()).toBe("42");
  });

  it("names a module relative to the working folder, with forward slashes, and reads one once", async () => {
    const file = await write(
      "report/once.mjs",
      `export default { apiVersion: 1, register() {} };`
    );
    const panels = await readPanels(
      ["report/once.mjs", file, "./report/once.mjs"],
      dir
    );
    expect(panels.map((panel) => panel.file)).toEqual(["report/once.mjs"]);
    expect(panels[0]?.code).not.toContain(dir);
    // Where each file starts is marked relative to the module's own folder.
    expect(panels[0]?.code).toContain("// once.mjs");
  });

  it("names a module outside the working folder by its file name, not by a path of this machine", async () => {
    const outside = await mkdtemp(join(tmpdir(), "autometa-panels-outside-"));
    try {
      const file = join(outside, "elsewhere.mjs");
      await writeFile(file, `export default { apiVersion: 1, register() {} };`);
      const [panel] = await readPanels([file], dir);
      expect(panel?.file).toBe("elsewhere.mjs");
      expect(panel?.code).not.toContain(outside);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("is AM3410 for a module that is not there, and names it", async () => {
    await expect(readPanels(["report/missing.mjs"], dir)).rejects.toMatchObject({
      code: AM3410,
      exitCode: 2,
      message: expect.stringContaining("report/missing.mjs"),
    });
  });

  it("is AM3410 for a module that does not build, with the bundler's first error and where it is", async () => {
    await write("report/broken.mjs", `export default { apiVersion: 1,, };`);
    await expect(readPanels(["report/broken.mjs"], dir)).rejects.toMatchObject({
      code: AM3410,
      message: expect.stringMatching(/broken\.mjs.*:1\)/s),
    });
    await write("report/unresolved.mjs", `import "./nope.js"; export default {};`);
    await expect(readPanels(["report/unresolved.mjs"], dir)).rejects.toMatchObject({
      code: AM3410,
      message: expect.stringContaining("nope.js"),
    });
  });

  it("is AM3411 for an API version the report does not offer, before the report is written", async () => {
    await write(
      "report/future.mjs",
      `export default { apiVersion: 2, register() {} };`
    );
    await expect(readPanels(["report/future.mjs"], dir)).rejects.toMatchObject({
      code: AM3411,
      exitCode: 2,
      message: expect.stringMatching(
        /report\/future\.mjs was written for panel API version 2.*offers version 1/
      ),
    });
  });

  it("is AM3411 for a module with no default export, no version, or no register", async () => {
    await write("report/named.mjs", `export const panel = { apiVersion: 1, register() {} };`);
    await expect(readPanels(["report/named.mjs"], dir)).rejects.toMatchObject({
      code: AM3411,
      message: expect.stringContaining("no default export"),
    });
    await write("report/unversioned.mjs", `export default { register() {} };`);
    await expect(readPanels(["report/unversioned.mjs"], dir)).rejects.toMatchObject({
      code: AM3411,
      message: expect.stringContaining("does not declare the panel API version"),
    });
    await write("report/noregister.mjs", `export default { apiVersion: 1 };`);
    await expect(readPanels(["report/noregister.mjs"], dir)).rejects.toMatchObject({
      code: AM3411,
    });
  });

  it("does not call register, and embeds a module that needs the page when it is evaluated", async () => {
    await write(
      "report/needs-page.mjs",
      `document.title = "x"; export default { apiVersion: 1, register() {} };`
    );
    const [panel] = await readPanels(["report/needs-page.mjs"], dir);
    expect(panel?.file).toBe("report/needs-page.mjs");
    // `register` was not run by the check: a module that records the call would have thrown here.
    await write(
      "report/records.mjs",
      `export default { apiVersion: 1, register() { throw new Error("register must not run at build time"); } };`
    );
    await expect(readPanels(["report/records.mjs"], dir)).resolves.toHaveLength(1);
  });
});
