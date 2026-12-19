import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { sharedState } from "@autometa/errors";
import { computeCoverage, loadSpec } from "@autometa/openapi";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { HTTP } from "../http";
import type { HTTPRequest } from "../http-request";
import { HTTP_EXCHANGE_MEDIA_TYPE, type HttpExchangeRecord } from "../ledger/record";
import { ledgerPlugin } from "../ledger/ledger";
import { forgetNamedSpecs } from "../named-spec";
import type { HTTPPlugin } from "../plugins";
import type { HttpSpec } from "../spec";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

const CAFE = `openapi: 3.0.3
info: { title: Cafe, version: 1.0.0 }
servers: [{ url: https://cafe.example.test/api }]
paths:
  /menu:
    get:
      operationId: listMenu
      responses: { "200": { description: The menu } }
  /orders:
    post:
      operationId: createOrder
      responses: { "201": { description: Placed }, "400": { description: Refused } }
  /orders/{orderId}:
    get:
      operationId: getOrder
      parameters: [{ name: orderId, in: path, required: true, schema: { type: string } }]
      responses: { "200": { description: The order }, "404": { description: None } }
`;

const KITCHEN = CAFE.replace("title: Cafe", "title: Kitchen").replace("listMenu", "listTickets");

/** What `@autometa/project` records before it imports a step file: the root, and the config's `openapi.specs`. */
const projectState = sharedState<{ root: string; openapiSpecs?: Record<string, { source: string; validate?: "error" | "warn" }> }>(
  "@autometa/project/root",
  2,
  "@autometa/http"
);
const attachApi = sharedState<unknown>("@autometa/executor/attach-api", 1, "@autometa/http");

const folders: string[] = [];
const project = (files: Record<string, string>): string => {
  const root = mkdtempSync(join(tmpdir(), "http-spec-name-"));
  folders.push(root);
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
};

const replying =
  (status = 200): HTTPTransport => ({
    async send<TRequest, TResponse>(
      _request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      return { status: status as StatusCode, statusText: "", headers: { "content-type": "application/json" }, data: {} as unknown as TResponse };
    },
  });

/** A plugin that keeps the spec each call was made with. */
const watching = (): { plugin: HTTPPlugin; specs: unknown[] } => {
  const specs: unknown[] = [];
  return { plugin: { onRequest: ({ exchange }) => void specs.push(exchange?.spec) }, specs };
};

beforeEach(() => {
  forgetNamedSpecs();
});

afterEach(() => {
  projectState.clear();
  attachApi.clear();
  forgetNamedSpecs();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("a client given its OpenAPI spec by the name the config gives it (D-175)", () => {
  it("loads the spec from the config's source, relative to the project root, and matches its calls against it", async () => {
    const root = project({ "specs/cafe.yaml": CAFE });
    projectState.set({ root, openapiSpecs: { cafe: { source: "specs/cafe.yaml" } } });
    const { plugin, specs } = watching();

    const http = HTTP.create({ transport: replying(), baseUrl: "https://cafe.example.test/api", spec: "cafe", plugins: [plugin] });
    await http.route("menu").get();

    const spec = specs[0] as { name: string; hash: string; match: (method: string, path: string) => { operationId: string } | undefined };
    expect(spec.name).toBe("cafe");
    expect(spec.hash).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(spec.match("GET", "/menu")?.operationId).toBe("listMenu");
    expect(spec.match("GET", "/orders/7")?.operationId).toBe("getOrder");
  });

  it("is the spec loadSpec gives the same file: the same hash, so coverage matches recorded calls on it", async () => {
    const root = project({ "specs/cafe.yaml": CAFE });
    projectState.set({ root, openapiSpecs: { cafe: { source: "specs/cafe.yaml" } } });
    const named = await HTTP.create({ spec: "cafe" }).resolveSpec();
    const direct = await loadSpec("specs/cafe.yaml", { name: "cafe", cwd: root });
    expect(named?.hash).toBe(direct.hash);
    expect(named?.name).toBe("cafe");
  });

  it("takes the name wherever a spec was taken: create, with, withSpec", async () => {
    const root = project({ "specs/cafe.yaml": CAFE, "specs/kitchen.yaml": KITCHEN });
    projectState.set({ root, openapiSpecs: { cafe: { source: "specs/cafe.yaml" }, kitchen: { source: "specs/kitchen.yaml" } } });
    const { plugin, specs } = watching();
    const base = HTTP.create({ transport: replying(), baseUrl: "https://x.example.test/api", plugins: [plugin] });

    await base.withSpec("cafe").route("menu").get();
    await base.with({ spec: "kitchen" }).route("menu").get();
    await base.with({ spec: "kitchen" }).with({ spec: null }).route("menu").get();
    await base.withSpec("kitchen").withSpec("cafe").route("menu").get();

    expect(specs.map((spec) => (spec as { name: string } | undefined)?.name)).toEqual(["cafe", "kitchen", undefined, "cafe"]);
  });

  it("reads each named spec once per process: clients, derived clients and calls share one load", async () => {
    const root = project({ "specs/cafe.yaml": CAFE });
    projectState.set({ root, openapiSpecs: { cafe: { source: "specs/cafe.yaml" } } });

    const first = await HTTP.create({ spec: "cafe" }).resolveSpec();
    // The file changes on disk: a client built later still gets the spec the process already loaded.
    writeFileSync(join(root, "specs/cafe.yaml"), KITCHEN);
    const second = await HTTP.create({ spec: "cafe" }).with({ baseUrl: "https://other.example.test" }).resolveSpec();
    const concurrent = await Promise.all([HTTP.create({ spec: "cafe" }).resolveSpec(), HTTP.create({ spec: "cafe" }).resolveSpec()]);

    expect(second).toBe(first);
    expect(concurrent[0]).toBe(first);
    expect(concurrent[1]).toBe(first);
  });

  it("loads concurrent first calls once, not once each", async () => {
    const root = project({ "specs/cafe.yaml": CAFE });
    projectState.set({ root, openapiSpecs: { cafe: { source: "specs/cafe.yaml" } } });
    const { plugin, specs } = watching();
    const http = HTTP.create({ transport: replying(), baseUrl: "https://cafe.example.test/api", spec: "cafe", plugins: [plugin] });

    await Promise.all([http.route("menu").get(), http.route("orders").post({}), http.route("orders", 1).get()]);

    expect(new Set(specs).size).toBe(1);
  });

  it("still takes a spec object, which is used as it is and never looked up", async () => {
    const spec = { name: "own", hash: "sha256:1", match: () => undefined };
    const http = HTTP.create({ spec });
    expect(http.getSpec()).toBe(spec);
    expect(await http.resolveSpec()).toBe(spec);
    expect(http.getSpecName()).toBeUndefined();
    const { plugin, specs } = watching();
    await http.plugin(plugin).with({ transport: replying() }).get();
    expect(specs).toEqual([spec]);
  });

  it("has the spec from getSpec() once it has loaded, and its name from getSpecName() always", async () => {
    const root = project({ "specs/cafe.yaml": CAFE });
    projectState.set({ root, openapiSpecs: { cafe: { source: "specs/cafe.yaml" } } });
    const http = HTTP.create({ spec: "cafe" });
    expect(http.getSpecName()).toBe("cafe");
    expect(http.getSpec()).toBeUndefined();
    const loaded = await http.resolveSpec();
    expect(http.getSpec()).toBe(loaded);
    expect(http.with({ baseUrl: "https://x.example.test" }).getSpec()).toBe(loaded);
  });

  it("resolves to no spec for a client that has none", async () => {
    expect(await HTTP.create().resolveSpec()).toBeUndefined();
    expect(HTTP.create().getSpecName()).toBeUndefined();
  });
});

describe("a spec name the config cannot resolve is AM4112", () => {
  it("names the specs the config has and the nearest one, when the client is built", () => {
    const root = project({});
    projectState.set({ root, openapiSpecs: { "back-office": { source: "a.yaml" }, api: { source: "b.yaml" }, catalogue: { source: "c.yaml" } } });

    let error: (Error & { code?: string }) | undefined;
    try {
      HTTP.create({ spec: "back-ofice" });
    } catch (caught) {
      error = caught as Error & { code?: string };
    }

    expect(error?.code).toBe("AM4112");
    expect(error?.name).toBe("HTTPBuilderError");
    expect(error?.message).toBe(
      'AM4112: The HTTP client was given the spec "back-ofice", but the config\'s `openapi.specs` has no spec of that name. ' +
        'Known: back-office, api, catalogue. Did you mean "back-office"?'
    );
  });

  it("leaves out the suggestion when nothing is close", () => {
    projectState.set({ root: project({}), openapiSpecs: { cafe: { source: "a.yaml" } } });
    expect(() => HTTP.create({ spec: "billing" })).toThrow(/Known: cafe\.$/u);
  });

  it("gives the same code, with a hint, for a config that has no openapi section", () => {
    projectState.set({ root: project({}) });
    expect(() => HTTP.create({ spec: "cafe" })).toThrow(/^AM4112: .*the config has no `openapi\.specs`.*openapi: \{ specs: \{ "cafe": \{ source:/su);
    expect(() => HTTP.create({}).withSpec("cafe")).toThrow(/AM4112/u);
    expect(() => HTTP.create({}).with({ spec: "cafe" })).toThrow(/AM4112/u);
  });

  it("is a call's failure, with a hint to pass an object, outside a run where no project is recorded", async () => {
    const http = HTTP.create({ transport: replying(), spec: "cafe" });
    await expect(http.get()).rejects.toThrow(/^AM4112: .*no project to resolve it against.*pass a spec object/su);
    await expect(http.resolveSpec()).rejects.toMatchObject({ code: "AM4112" });
  });

  it("leaves a spec file that cannot be read to the loader's own error, and tries again on the next call", async () => {
    const root = project({});
    projectState.set({ root, openapiSpecs: { cafe: { source: "specs/cafe.yaml" } } });
    const http = HTTP.create({ transport: replying(), baseUrl: "https://cafe.example.test/api", spec: "cafe" });

    await expect(http.route("menu").get()).rejects.toThrow(/AM4401/u);

    mkdirSync(join(root, "specs"));
    writeFileSync(join(root, "specs/cafe.yaml"), CAFE);
    await expect(http.route("menu").get()).resolves.toMatchObject({ status: 200 });
  });
});

/** A stand-in for the executor's attach API, the seam the ledger reads: it keeps what each step attaches. */
function recordingRun() {
  const attached: HttpExchangeRecord[] = [];
  const storage = new AsyncLocalStorage<{ pickle: { id: string; name: string }; step: { id: string; keyword: string; text: string } }>();
  attachApi.set({
    tryGetAttachmentContext: () => storage.getStore(),
    attach: async (body: string, mediaType: string) => {
      if (mediaType === HTTP_EXCHANGE_MEDIA_TYPE) attached.push(JSON.parse(body) as HttpExchangeRecord);
    },
  });
  return {
    attached,
    inScenario: <T>(name: string, run: () => Promise<T>): Promise<T> =>
      storage.run({ pickle: { id: name, name }, step: { id: `${name}-step`, keyword: "When ", text: "I call the cafe" } }, run),
  };
}

describe("the exchanges of a client given its spec by name", () => {
  it("count toward that spec's coverage exactly as the exchanges of a client given the spec object do", async () => {
    const root = project({ "specs/cafe.yaml": CAFE });
    projectState.set({ root, openapiSpecs: { cafe: { source: "specs/cafe.yaml" } } });
    const run = recordingRun();
    const object = await loadSpec("specs/cafe.yaml", { name: "cafe", cwd: root });

    const calls = async (spec: string | typeof object, status: number): Promise<HttpExchangeRecord[]> => {
      const before = run.attached.length;
      const http = HTTP.create({
        transport: replying(status),
        baseUrl: "https://cafe.example.test/api",
        spec,
        plugins: [ledgerPlugin()],
      });
      await run.inScenario(`scenario ${String(typeof spec === "string")}`, async () => {
        await http.route("menu").get();
        await http.route("orders").post({});
        await http.route("orders", "ord-1").get();
        await http.route("admin", "audit").get();
      });
      return run.attached.slice(before);
    };

    const byObject = await calls(object, 404);
    const byName = await calls("cafe", 404);

    // The same records, whichever way the client was given the spec.
    expect(byName).toHaveLength(4);
    expect(byName.map(({ durationMs: _d, step: _s, ...rest }) => rest)).toEqual(byObject.map(({ durationMs: _d, step: _s, ...rest }) => rest));
    expect(byName.map((record) => [record.spec, record.specHash])).toEqual(byObject.map((record) => [record.spec, record.specHash]));
    expect(byName.map((record) => record.operationId)).toEqual(["listMenu", "createOrder", "getOrder", undefined]);

    // And the same coverage of the spec the config names.
    const observe = (records: HttpExchangeRecord[]) =>
      records.map((exchange) => ({ exchange, scenario: { name: "the cafe answers" } }));
    const options = { sources: 1 };
    expect(computeCoverage(object, observe(byName), options)).toEqual(computeCoverage(object, observe(byObject), options));
    const report = computeCoverage(object, observe(byName), options);
    expect(report.measures.operations).toEqual({ covered: 3, total: 3, percent: 100 });
    expect(report.skipped).toEqual({ otherSpecs: [], withoutSpec: 0 });
  });
});

describe("a spec loaded with @autometa/openapi", () => {
  it("is accepted as it is by HTTP.create and withSpec, as a spec object", async () => {
    const root = project({ "specs/cafe.yaml": CAFE });
    const spec = await loadSpec("specs/cafe.yaml", { cwd: root });
    const asHttpSpec: HttpSpec = spec;

    expect(HTTP.create({ spec })).toBeInstanceOf(HTTP);
    expect(HTTP.create().withSpec(asHttpSpec)).toBeInstanceOf(HTTP);
  });
});
