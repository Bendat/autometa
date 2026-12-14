import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * The built entry points, as a project loads them, in a Node process of their own. `@autometa/http/runner` and
 * `@autometa/http/steps` must share one copy of the client and of its error classes with `@autometa/http`: a second copy
 * makes `instanceof HTTP`, `rejects.toThrow(HTTPError)` and `HTTP.registerSharedPlugin` quietly stop agreeing. And the
 * plain `@autometa/http` entry (`dist/index.*` and its direct chunks) must stay free of `@autometa/suite-tree` and
 * `@autometa/env` (D-18). Skipped where the package was not built (CI builds before it tests).
 */
const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const built =
  existsSync(join(dist, "runner", "index.js")) &&
  existsSync(join(dist, "runner", "index.cjs")) &&
  existsSync(join(dist, "steps", "index.js")) &&
  existsSync(join(dist, "steps", "index.cjs"));

/** What the child reports. It uses a port nothing listens on, so a call fails at once with a transport error. */
const probe = (load: string) => `
  ${load}
  (async () => {
    const seen = [];
    main.HTTP.registerSharedPlugin({ name: "probe", onRequest: ({ request }) => { seen.push(request.fullUrl); } });
    const world = { cleanup: { add() {} }, signal: new AbortController().signal };
    const client = runner.httpClient({ baseUrl: "http://127.0.0.1:1" }).factory(world);
    const failure = await client.route("probe").get().catch((error) => error);
    const pack = steps.defineHttpSteps("dist-probe", {
      responses: { ping: "Probe Ping" },
      actions: { "I probe": { request: "GET /probe", storeAs: "ping" } },
      checks: { "it probed": { response: "ping", status: 200 } },
    });
    const techPack = steps.httpSteps.with({ http: "backOffice" });
    console.log(JSON.stringify({
      instance: client instanceof main.HTTP,
      httpError: failure instanceof main.HTTPError,
      transportError: failure instanceof main.HTTPTransportError,
      seen,
      hasSteps: typeof steps.defineHttpSteps === "function" && typeof steps.httpOutcomeSteps === "object" && typeof steps.httpSteps === "object",
      hasStatusParam: steps.statusCodeParam?.kind === "parameterType",
      packMetaName: suiteTree.readPack(pack)?.name,
      techPackName: suiteTree.readPack(techPack)?.name,
    }));
  })();
`;

const scripts: Record<string, () => string[]> = {
  ESM: () => [
    "--input-type=module",
    "-e",
    probe(`import * as main from ${JSON.stringify(pathToFileURL(join(dist, "index.js")).href)};
           import * as runner from ${JSON.stringify(pathToFileURL(join(dist, "runner", "index.js")).href)};
           import * as steps from ${JSON.stringify(pathToFileURL(join(dist, "steps", "index.js")).href)};
           import * as suiteTree from "@autometa/suite-tree";`),
  ],
  CJS: () => [
    "-e",
    probe(`const main = require(${JSON.stringify(join(dist, "index.cjs"))});
           const runner = require(${JSON.stringify(join(dist, "runner", "index.cjs"))});
           const steps = require(${JSON.stringify(join(dist, "steps", "index.cjs"))});
           const suiteTree = require("@autometa/suite-tree");`),
  ],
};

describe.skipIf(!built).each(Object.keys(scripts))("the built %s entry points", (format) => {
  it("share one copy of HTTP and HTTPError across main, /runner, and /steps", () => {
    const output = execFileSync(process.execPath, (scripts[format] as () => string[])(), { encoding: "utf8", cwd: join(dist, "..") });
    expect(JSON.parse(output.trim().split("\n").pop() as string)).toEqual({
      instance: true,
      httpError: true,
      transportError: true,
      seen: ["http://127.0.0.1:1/probe"],
      hasSteps: true,
      hasStatusParam: true,
      packMetaName: "dist-probe",
      techPackName: "http-steps:backOffice",
    });
  });
});

describe.skipIf(!built)("plain @autometa/http stays runner-free (D-18)", () => {
  it("imports neither @autometa/suite-tree nor @autometa/env from dist/index.* or its direct chunks", () => {
    const checkBundleGraph = (entryFile: string, ext: ".js" | ".cjs") => {
      const visited = new Set<string>();
      const queue = [entryFile];
      const chunkPattern = ext === ".js" ? /from\s+['"]\.\/(chunk-[^'"]+\.js)['"]/g : /require\(['"]\.\/(chunk-[^'"]+\.cjs)['"]\)/g;
      while (queue.length > 0) {
        const rel = queue.shift() as string;
        if (visited.has(rel)) continue;
        visited.add(rel);
        const contents = readFileSync(join(dist, rel), "utf8");
        expect(contents).not.toContain("@autometa/suite-tree");
        expect(contents).not.toContain("@autometa/env");
        chunkPattern.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = chunkPattern.exec(contents)) !== null) {
          if (match[1]) queue.push(match[1]);
        }
      }
    };
    checkBundleGraph("index.js", ".js");
    checkBundleGraph("index.cjs", ".cjs");
  });
});
