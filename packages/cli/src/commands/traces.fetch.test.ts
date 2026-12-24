import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { clearMaskNames, clearSecrets } from "@autometa/env";
import { HTTP_EXCHANGE_MEDIA_TYPE, TRACE_MEDIA_TYPE } from "@autometa/messages";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { loadTracesFetch, tracesFetch } from "./traces";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TRACE = "0af7651916cd43dd8448eb211c80319c";
const CALL = "b7ad6b7169203331";

/** A backend that has one server span under the call, named with the tenant's key and a token. */
const backend = createServer((request, response) => {
  if (request.headers["authorization"] !== "Bearer read-token") {
    response.writeHead(401).end();
    return;
  }
  response.writeHead(200, { "content-type": "application/json" }).end(
    JSON.stringify({
      result: {
        resourceSpans: [
          {
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: TRACE,
                    spanId: "00f067aa0ba902b7",
                    parentSpanId: CALL,
                    name: "charge tenant-k3y-0001 and till-pa55-0002 by card-n0de-0003",
                    startTimeUnixNano: "1000000",
                    endTimeUnixNano: "2000000",
                  },
                ],
              },
            ],
          },
        ],
      },
    })
  );
});

let url = "";
const roots: string[] = [];

beforeAll(async () => {
  await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(backend.address() as AddressInfo).port}/api/v3/traces/{traceId}`;
});
afterEach(() => {
  clearSecrets();
  clearMaskNames();
});
afterAll(() => {
  backend.close();
  roots.forEach((root) => rmSync(root, { recursive: true, force: true }));
});

const project = (config: string): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "traces-command-")));
  roots.push(root);
  for (const name of ["autometa", "config", "env", "suite-tree"]) {
    const link = join(root, "node_modules", "@autometa", name);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(resolve(packageDir, "..", name), link, "junction");
  }
  writeFileSync(join(root, "package.json"), `{"name":"cafe","type":"module"}`);
  writeFileSync(join(root, "autometa.config.ts"), config);
  writeFileSync(join(root, ".env"), "CAFE_TENANT=tenant-k3y-0001\nCAFE_CARD=card-n0de-0003\n");
  mkdirSync(join(root, "steps"));
  writeFileSync(
    join(root, "steps", "suite.ts"),
    `import { defineEnv, defineSuite, e } from "@autometa/autometa";

export const root = defineSuite({ env: defineEnv({ CAFE_CARD: e.string().secret() }) });
`
  );
  mkdirSync(join(root, "reports"));
  const attachment = (mediaType: string, body: unknown) => ({
    attachment: { testCaseStartedId: "a1", body: JSON.stringify(body), contentEncoding: "IDENTITY", mediaType },
  });
  const envelopes = [
    { testRunStarted: { id: "run-1" } },
    attachment(HTTP_EXCHANGE_MEDIA_TYPE, {
      version: 1,
      durationMs: 5,
      trace: { traceId: TRACE, spanIds: [CALL], sampled: true, startMs: 1000 },
    }),
    { testStepFinished: { testCaseStartedId: "a1", testStepResult: { status: "FAILED" } } },
    { testRunFinished: { success: false } },
  ];
  writeFileSync(join(root, "reports", "run.ndjson"), `${envelopes.map((each) => JSON.stringify(each)).join("\n")}\n`);
  return root;
};

const configured = (tracing: string): string => `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["steps"] },
    reporting: { redact: ["CAFE_TENANT"] },
    ${tracing}
  },
});
`;

const sourced = (): string =>
  configured(
    `tracing: { propagate: true, source: { otlp: { url: ${JSON.stringify(url)}, headers: { authorization: "Bearer read-token" } } } },`
  );

describe("autometa traces fetch", () => {
  it("fetches from the configured source into reports/run.ndjson, masking what the project declares secret", async () => {
    const root = project(sourced());

    const outcome = await tracesFetch({ cwd: root, wait: "300ms", env: { TILL_PASSWORD: "till-pa55-0002" } });

    expect(outcome).toMatchObject({ exitCode: 0, stdout: ["Traces: 1 found."] });
    const written = readFileSync(join(root, "reports", "run.ndjson"), "utf8");
    expect(written).toContain(TRACE_MEDIA_TYPE);
    expect(written).toContain("charge ‹CAFE_TENANT› and ‹TILL_PASSWORD› by ‹CAFE_CARD›");
    expect(written).not.toContain("tenant-k3y-0001");
    expect(written).not.toContain("card-n0de-0003");
  });

  it("says what a second run has no need to fetch", async () => {
    const root = project(sourced());
    await tracesFetch({ cwd: root, wait: "300ms", env: {} });
    expect((await tracesFetch({ cwd: root, env: {} })).stdout).toEqual(["No traces to fetch, 1 already there."]);
  });

  it("says why there is nothing to fetch", async () => {
    const root = project(sourced());
    const stream = join(root, "reports", "run.ndjson");
    const lines = readFileSync(stream, "utf8").split("\n");

    writeFileSync(stream, lines.filter((line) => !line.includes("http-exchange")).join("\n"));
    expect((await tracesFetch({ cwd: root, env: {} })).stdout[0]).toContain("no recorded request carries one");

    writeFileSync(stream, lines.join("\n").replace('"status":"FAILED"', '"status":"PASSED"'));
    expect((await tracesFetch({ cwd: root, env: {} })).stdout[0]).toContain("no failed scenario recorded a request");
  });

  it("is exit code 2 with no source in the config", async () => {
    const root = project(configured(""));
    await expect(tracesFetch({ cwd: root })).rejects.toMatchObject({ code: "AM4603", exitCode: 2 });
  });

  it.each([
    [{ scope: "some" }, "--scope"],
    [{ wait: "soon" }, "--wait"],
    [{ maxTraces: "0" }, "--max-traces"],
    [{ maxSpans: "many" }, "--max-spans"],
  ])("is exit code 2 for %o", async (options, option) => {
    await expect(tracesFetch({ cwd: "/nowhere", ...options })).rejects.toThrow(option);
    await expect(tracesFetch({ cwd: "/nowhere", ...options })).rejects.toMatchObject({ code: "AM4608", exitCode: 2 });
  });

  it("says how to install the add-on when it is missing", async () => {
    const missing = Object.assign(new Error("Cannot find package '@autometa/traces-fetch' imported from /x"), {
      code: "ERR_MODULE_NOT_FOUND",
    });
    await expect(loadTracesFetch(() => Promise.reject(missing))).rejects.toMatchObject({ code: "AM4604", exitCode: 2 });
    await expect(loadTracesFetch(() => Promise.reject(new Error("broke")))).rejects.toThrow("broke");
  });
});
