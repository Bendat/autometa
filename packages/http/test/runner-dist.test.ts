import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * The built entry points, as a project loads them, in a Node process of their own. `@autometa/http/runner` must share one
 * copy of the client and of its error classes with `@autometa/http`: a second copy makes `instanceof HTTP`,
 * `rejects.toThrow(HTTPError)` and `HTTP.registerSharedPlugin` quietly stop agreeing. Skipped where the package was not
 * built (CI builds before it tests).
 */
const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const built = existsSync(join(dist, "runner", "index.js")) && existsSync(join(dist, "runner", "index.cjs"));

/** What the child reports. It uses a port nothing listens on, so a call fails at once with a transport error. */
const probe = (load: string) => `
  ${load}
  (async () => {
    const seen = [];
    main.HTTP.registerSharedPlugin({ name: "probe", onRequest: ({ request }) => { seen.push(request.fullUrl); } });
    const world = { cleanup: { add() {} }, signal: new AbortController().signal };
    const client = runner.httpClient({ baseUrl: "http://127.0.0.1:1" }).factory(world);
    const failure = await client.route("probe").get().catch((error) => error);
    console.log(JSON.stringify({
      instance: client instanceof main.HTTP,
      httpError: failure instanceof main.HTTPError,
      transportError: failure instanceof main.HTTPTransportError,
      seen,
    }));
  })();
`;

const scripts: Record<string, () => string[]> = {
  ESM: () => [
    "--input-type=module",
    "-e",
    probe(`import * as main from ${JSON.stringify(pathToFileURL(join(dist, "index.js")).href)};
           import * as runner from ${JSON.stringify(pathToFileURL(join(dist, "runner", "index.js")).href)};`),
  ],
  CJS: () => [
    "-e",
    probe(`const main = require(${JSON.stringify(join(dist, "index.cjs"))});
           const runner = require(${JSON.stringify(join(dist, "runner", "index.cjs"))});`),
  ],
};

describe.skipIf(!built).each(Object.keys(scripts))("the built %s entry points", (format) => {
  it("build a client that is an instance of the HTTP of the main entry, fail with its error classes, and reach its shared plugins", () => {
    const output = execFileSync(process.execPath, (scripts[format] as () => string[])(), { encoding: "utf8", cwd: join(dist, "..") });
    expect(JSON.parse(output.trim().split("\n").pop() as string)).toEqual({
      instance: true,
      httpError: true,
      transportError: true,
      seen: ["http://127.0.0.1:1/probe"],
    });
  });
});
