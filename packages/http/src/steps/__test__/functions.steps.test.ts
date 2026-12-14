import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearSecrets, defineEnv, e } from "@autometa/env";
import { clearStepDocstring, setStepDocstringInfo } from "@autometa/executor";
import {
  createTreeEnvironment,
  defineSuite,
  getRegistry,
  readNode,
  resetRegistry,
  type HookRegistration,
  type NodeMeta,
  type StepRegistration,
} from "@autometa/suite-tree";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HTTPRequest } from "../../http-request";
import { httpClient } from "../../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../../types";
import { defineHttpSteps, httpSteps } from "../index";

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);
const metaOf = (node: unknown): NodeMeta => readNode(node) as NodeMeta;

type BuiltStep = { expression: string; keyword: string; handler: (world: unknown, ...args: unknown[]) => Promise<void> };

function buildEnv(node: unknown) {
  const meta = metaOf(node);
  const chain = chainOf(meta);
  const chainPaths = new Set(chain.map((m) => m.path));
  const registrations = getRegistry().registrations.filter((entry) => chainPaths.has(entry.node));
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain,
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as { steps: readonly BuiltStep[] };
}

function stepByExpr(steps: readonly BuiltStep[], expression: string): BuiltStep {
  const found = [...steps].reverse().find((s) => s.expression === expression);
  if (!found) {
    throw new Error(`Missing step "${expression}"`);
  }
  return found;
}

function mockTransport(
  handler: (req: HTTPRequest<unknown>) => HTTPTransportResponse<unknown>
): { readonly transport: HTTPTransport; readonly requests: HTTPRequest<unknown>[] } {
  const requests: HTTPRequest<unknown>[] = [];
  return {
    requests,
    transport: {
      async send<TRequest, TResponse>(
        request: HTTPRequest<TRequest>,
        _options: HTTPAdditionalOptions<Record<string, unknown>>
      ): Promise<HTTPTransportResponse<TResponse>> {
        requests.push(request as HTTPRequest<unknown>);
        return handler(request as HTTPRequest<unknown>) as HTTPTransportResponse<TResponse>;
      },
    },
  };
}

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const fromB64 = (text: string) => Buffer.from(text, "base64").toString("utf8");

const tempDirs: string[] = [];

beforeEach(() => {
  resetRegistry();
});

afterEach(() => {
  clearSecrets();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

const created = (data: unknown): HTTPTransportResponse<unknown> => ({
  status: 201 as StatusCode,
  statusText: "Created",
  headers: { "content-type": "application/json" },
  data,
});

describe("tier 1: functions in the request", () => {
  it("sends base64(json(...)) as the encoded value, in a body, a header and a query parameter", async () => {
    const { transport, requests } = mockTransport(() => created({ ticket: "ord_1", city: { CityNO: 41 } }));
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [httpSteps],
    });
    const { steps } = buildEnv(root);
    const raw = {};

    await stepByExpr(steps, "I POST {word}").handler(raw, "/orders");
    await stepByExpr(steps, "I save the response as {string}").handler(raw, "placed");

    setStepDocstringInfo(raw, {
      content: '{ "message": { "data": "#(base64(json(placed.data.city)))", "attributes": { "ticket": "#(placed.data.ticket)" } } }',
      mediaType: "json",
    });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await stepByExpr(steps, "the header {string} is {string}").handler(raw, "x-city", "#(base64url(json(placed.data.city)))");
    await stepByExpr(steps, "the query parameter {string} is {string}").handler(raw, "next", "#(base64url('subjects?>>>'))");
    await stepByExpr(steps, "the header {string} is {string}").handler(raw, "x-next", "#(urlencode('/orders?a=1&b=2'))");
    await stepByExpr(steps, "I POST {word}").handler(raw, "/push");

    const sent = requests[1];
    const body = sent?.data as { message: { data: string; attributes: { ticket: string } } };
    expect(body.message.data).not.toContain("#(");
    expect(JSON.parse(fromB64(body.message.data))).toEqual({ CityNO: 41 });
    expect(body.message.attributes.ticket).toBe("ord_1");
    expect(sent?.headers["x-city"]).toBe(b64('{"CityNO":41}').replace(/=+$/, ""));
    expect(sent?.headers["x-next"]).toBe("%2Forders%3Fa%3D1%26b%3D2");
    expect(sent?.fullUrl).toContain(`next=${b64("subjects?>>>").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`);
  });

  it("sends a body that is text as raw text, and bytes as raw bytes", async () => {
    const { transport, requests } = mockTransport(() => created({ ticket: "ord_1" }));
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [httpSteps],
    });
    const { steps } = buildEnv(root);
    const raw = {};
    await stepByExpr(steps, "I POST {word}").handler(raw, "/orders");
    await stepByExpr(steps, "I save the response as {string}").handler(raw, "placed");

    setStepDocstringInfo(raw, { content: "#(base64(json(placed.data)))" });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/text");
    expect(requests[1]?.data).toBe(b64('{"ticket":"ord_1"}'));
    expect(requests[1]?.rawBody).toBe(true);

    setStepDocstringInfo(raw, { content: "#(gzip(json(placed.data)))" });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/bytes");
    expect(requests[2]?.rawBody).toBe(true);
    expect(ArrayBuffer.isView(requests[2]?.data)).toBe(true);

    // An object body is still sent as JSON.
    setStepDocstringInfo(raw, { content: '{"a":1}', mediaType: "json" });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/json");
    expect(requests[3]?.rawBody).toBeUndefined();
    expect(requests[3]?.data).toEqual({ a: 1 });
  });

  it("uses a function the pack declares, and says so when the name is built in or not a function", async () => {
    const { transport, requests } = mockTransport(() => created({}));
    const pack = httpSteps.with({
      functions: { legacyDate: (iso: unknown) => String(iso).slice(0, 10).replaceAll("-", "") },
    });
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [pack],
    });
    const { steps } = buildEnv(root);
    const raw = {};
    await stepByExpr(steps, "the header {string} is {string}").handler(raw, "x-date", "#(legacyDate('2026-12-14T10:00:00Z'))");
    await stepByExpr(steps, "I GET {word}").handler(raw, "/orders");
    expect(requests[0]?.headers["x-date"]).toBe("20261214");

    expect(() => httpSteps.with({ functions: { base64: () => "x" } })).toThrowError(/AM4501.*"base64".*built in/s);
    expect(() => httpSteps.with({ functions: { double: "nope" as never } })).toThrowError(/AM4501.*"double".*function/s);
    expect(() => httpSteps.with({ functions: null as never })).toThrowError(/AM4501/);
    expect(() => httpSteps.with({ functions: { "not a name": () => 1 } })).toThrowError(/AM4501/);
  });

  it("an unknown function is AM4502 with the nearest name, and a malformed call is AM4502", async () => {
    const { transport } = mockTransport(() => created({}));
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [httpSteps],
    });
    const { steps } = buildEnv(root);
    const raw = {};
    await expect(stepByExpr(steps, "the header {string} is {string}").handler(raw, "x", "#(nope(x))")).rejects.toThrowError(/AM4502.*unknown function "nope"/s);
    await expect(stepByExpr(steps, "the header {string} is {string}").handler(raw, "x", "#(bas64('x'))")).rejects.toThrowError(/AM4502.*Did you mean "base64"/s);
    await expect(stepByExpr(steps, "the header {string} is {string}").handler(raw, "x", "#(base64('x')")).rejects.toThrowError(/AM4502/);
    await expect(stepByExpr(steps, "the header {string} is {string}").handler(raw, "x", "#(base64(json(missing)))")).rejects.toThrowError(/AM4502/);
  });

  it("a function that throws is AM4510", async () => {
    const { transport } = mockTransport(() => created({}));
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [httpSteps],
    });
    const { steps } = buildEnv(root);
    await expect(
      stepByExpr(steps, "the header {string} is {string}").handler({}, "x", "#(parseJson('not json'))")
    ).rejects.toThrowError(/AM4510.*parseJson/s);
  });

  it("file('x') reads a payload file the way the request body step does", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autometa-http-functions-"));
    tempDirs.push(dir);
    mkdirSync(join(dir, "nested"));
    writeFileSync(join(dir, "order.json"), JSON.stringify({ drink: "#(drink)", note: "#(file('note.txt'))" }), "utf8");
    writeFileSync(join(dir, "note.txt"), "hello #(env.CAFE_NAME)", "utf8");
    writeFileSync(join(dir, "loop.json"), JSON.stringify({ again: "#(file('loop.json'))" }), "utf8");
    writeFileSync(join(dir, "nested", "deep.txt"), "deep", "utf8");

    const { transport, requests } = mockTransport(() => created({ drink: "Latte" }));
    const root = defineSuite({
      env: defineEnv({ CAFE_NAME: e.string().default("the cafe") }),
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [httpSteps.with({ payloadDir: dir })],
    });
    const { steps } = buildEnv(root);
    const raw = {};

    await stepByExpr(steps, "I POST {word}").handler(raw, "/orders");
    await stepByExpr(steps, "I save the response as {string}").handler(raw, "placed");

    // The step and the function read a file the same way: JSON is parsed, placeholders are resolved.
    await stepByExpr(steps, "the request body is the file {string}").handler(raw, "note.txt");
    await stepByExpr(steps, "I POST {word}").handler(raw, "/via-step");
    expect(requests[1]?.data).toBe("hello the cafe");

    setStepDocstringInfo(raw, { content: '{ "inline": "#(file(\'note.txt\'))", "nested": "#(file(\'nested/deep.txt\'))" }', mediaType: "json" });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/via-function");
    expect(requests[2]?.data).toEqual({ inline: "hello the cafe", nested: "deep" });

    setStepDocstringInfo(raw, { content: "#(base64(file('note.txt')))" });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/encoded");
    expect(requests[3]?.data).toBe(b64("hello the cafe"));

    // A file that includes itself is AM4510; a missing file and a path out of the folder are refused.
    setStepDocstringInfo(raw, { content: "#(file('loop.json'))" });
    await expect(stepByExpr(steps, "the request body is:").handler(raw)).rejects.toThrowError(/AM4510.*loop\.json/s);
    clearStepDocstring(raw);
    setStepDocstringInfo(raw, { content: "#(file('missing.json'))" });
    await expect(stepByExpr(steps, "the request body is:").handler(raw)).rejects.toThrowError(/AM4505.*missing\.json/s);
    clearStepDocstring(raw);
    setStepDocstringInfo(raw, { content: "#(file('../escape.txt'))" });
    await expect(stepByExpr(steps, "the request body is:").handler(raw)).rejects.toThrowError(/AM4510.*escape\.txt/s);
    clearStepDocstring(raw);
  });
});

describe("a secret that goes through a function stays masked in failure output", () => {
  it("masks the base64 of a secret's JSON in the failure of a check", async () => {
    const secret = "secret-cafe-123";
    const encoded = b64(JSON.stringify(secret));
    const { transport, requests } = mockTransport(() => ({
      status: 500 as StatusCode,
      statusText: "Internal Server Error",
      headers: { "content-type": "application/json" },
      data: { error: "rejected" },
    }));
    const root = defineSuite({
      env: defineEnv({ CAFE_TOKEN: e.string().secret().default(secret) }),
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [httpSteps],
    });
    const { steps } = buildEnv(root);
    const raw = {};

    setStepDocstringInfo(raw, { content: '{ "credential": "#(base64(json(env.CAFE_TOKEN)))" }', mediaType: "json" });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await stepByExpr(steps, "the header {string} is {string}").handler(raw, "x-credential", "#(base64(json(env.CAFE_TOKEN)))");
    await stepByExpr(steps, "I POST {word}").handler(raw, "/orders");

    // The encoded value went out, and only the failure output hides it.
    expect((requests[0]?.data as { credential: string }).credential).toBe(encoded);
    expect(requests[0]?.headers["x-credential"]).toBe(encoded);

    const failure = await stepByExpr(steps, "the status is {int}")
      .handler(raw, 201)
      .catch((error: unknown) => error as Error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).not.toContain(encoded);
    expect((failure as Error).message).not.toContain(secret);
    expect((failure as Error).message).toContain("‹");
    expect((failure as Error).message).toContain("x-credential: ‹");
  });
});

describe("tier 2: functions in a mapped step", () => {
  it("declares functions on the config and uses them, with the built-ins, in a body", async () => {
    const { transport, requests } = mockTransport(() => created({ ticket: "ord_9" }));
    const pack = defineHttpSteps("messages", {
      responses: { sent: "Send Message" },
      functions: { cents: (amount: unknown) => Math.round(Number(amount) * 100) },
      actions: {
        "I send the change {string}": {
          args: ["change"],
          request: "POST /push",
          headers: { "x-total": "#(cents('4.5'))" },
          body: { message: { data: "#(base64(json(change)))", total: "#(cents('4.5'))" } },
          storeAs: "sent",
        },
        "I send a plain text body": {
          request: "POST /text",
          body: "#(base64('flat white'))",
          storeAs: "sent",
        },
      },
    });
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [pack],
    });
    const { steps } = buildEnv(root);
    const raw = {};
    await stepByExpr(steps, "I send the change {string}").handler(raw, "Latte");
    const body = requests[0]?.data as { message: { data: string; total: number } };
    expect(fromB64(body.message.data)).toBe('"Latte"');
    expect(body.message.total).toBe(450);
    expect(requests[0]?.headers["x-total"]).toBe("450");

    await stepByExpr(steps, "I send a plain text body").handler(raw);
    expect(requests[1]?.data).toBe(b64("flat white"));
    expect(requests[1]?.rawBody).toBe(true);
  });

  it("an unknown function in a template is AM4502 where the mapping is defined", () => {
    expect(() =>
      defineHttpSteps("messages", {
        responses: { sent: "Send Message" },
        actions: {
          "I send a message": { request: "POST /push", body: { data: "#(bas64('x'))" }, storeAs: "sent" },
        },
      })
    ).toThrowError(/AM4502.*unknown function "bas64".*Did you mean "base64"/s);

    expect(() =>
      defineHttpSteps("messages", {
        responses: { sent: "Send Message" },
        checks: {
          "the message is encoded": { response: "sent", matches: { data: "#(nope('x'))" } },
        },
      })
    ).toThrowError(/AM4502.*unknown function "nope"/s);
  });

  it("a built-in name or a non-function in functions is AM4501", () => {
    expect(() =>
      defineHttpSteps("messages", { responses: { sent: "Send" }, functions: { json: () => "x" } })
    ).toThrowError(/AM4501.*"json".*built in/s);
    expect(() =>
      defineHttpSteps("messages", { responses: { sent: "Send" }, functions: { cents: 3 as never } })
    ).toThrowError(/AM4501.*"cents".*function/s);
  });

  it("a mapped check compares against an encoded value", async () => {
    const { transport } = mockTransport(() => created({ data: b64('"Latte"') }));
    const pack = defineHttpSteps("messages", {
      responses: { sent: "Send Message" },
      actions: { "I send a message": { request: "POST /push", storeAs: "sent" } },
      checks: {
        "the pushed data is for {string}": {
          args: ["name"],
          response: "sent",
          matches: { data: "#(base64(json(name)))" },
        },
      },
    });
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [pack],
    });
    const { steps } = buildEnv(root);
    const raw = {};
    await stepByExpr(steps, "I send a message").handler(raw);
    await stepByExpr(steps, "the pushed data is for {string}").handler(raw, "Latte");
    await expect(stepByExpr(steps, "the pushed data is for {string}").handler(raw, "Mocha")).rejects.toThrowError();
  });
});
