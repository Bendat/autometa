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
import { beforeEach, describe, expect, it } from "vitest";
import type { HTTPRequest } from "../../http-request";
import { httpClient } from "../../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../../types";
import { httpSteps } from "../index";

// PF-10: in a check, an untagged doc string that is valid JSON is read as JSON; a request body stays as written.

type Step = { expression: string; handler: (world: unknown, ...args: unknown[]) => Promise<void> };

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

function stepsOf(node: unknown): readonly Step[] {
  const meta = readNode(node) as NodeMeta;
  const chain = chainOf(meta);
  const chainPaths = new Set(chain.map((m) => m.path));
  const registrations = getRegistry().registrations.filter((entry) => chainPaths.has(entry.node));
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain,
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }).steps as unknown as readonly Step[];
}

function stepByExpr(steps: readonly Step[], expression: string): Step {
  const found = [...steps].reverse().find((s) => s.expression === expression);
  if (!found) {
    throw new Error(`Missing step "${expression}"`);
  }
  return found;
}

function answering(data: unknown, contentType = "application/json") {
  const requests: HTTPRequest<unknown>[] = [];
  const transport: HTTPTransport = {
    async send<TRequest, TResponse>(
      request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      requests.push(request as HTTPRequest<unknown>);
      return {
        status: 200 as StatusCode,
        statusText: "OK",
        headers: { "content-type": contentType },
        data,
      } as HTTPTransportResponse<TResponse>;
    },
  };
  const root = defineSuite({
    fixtures() {
      return { http: httpClient({ transport, baseUrl: "https://cafe.test" }) };
    },
  }).group("doc-strings", {
    fixtures({ override }) {
      return { http: override(({ http }) => http.allowPlainText(true)) };
    },
    use: [httpSteps],
  });
  return { steps: stepsOf(root), requests };
}

async function check(
  steps: readonly Step[],
  step: "the response matches:" | "the response contains:",
  content: string,
  mediaType?: string
): Promise<Error | undefined> {
  const raw = {};
  await stepByExpr(steps, "I GET {word}").handler(raw, "/answer");
  setStepDocstringInfo(raw, mediaType === undefined ? { content } : { content, mediaType });
  try {
    await stepByExpr(steps, step).handler(raw);
    return undefined;
  } catch (error) {
    return error as Error;
  } finally {
    clearStepDocstring(raw);
  }
}

beforeEach(() => {
  resetRegistry();
});

describe("an untagged doc string in a technical check", () => {
  it.each([
    ["true", true],
    ["false", false],
    ["null", null],
    ["42", 42],
    ["-1.5", -1.5],
    ['"hello"', "hello"],
    ["[1, 2]", [1, 2]],
    ['{ "a": 1 }', { a: 1 }],
    ["  true  ", true],
  ])("reads %s as JSON when it is valid JSON", async (content, answer) => {
    const { steps } = answering(answer);
    expect(await check(steps, "the response matches:", content)).toBeUndefined();
  });

  it("reads a JSON scalar in `contains:` too", async () => {
    const { steps } = answering(42);
    expect(await check(steps, "the response contains:", "42")).toBeUndefined();
  });

  it("keeps text that is not valid JSON as text", async () => {
    const { steps } = answering("pong from the cafe", "text/plain");
    expect(await check(steps, "the response matches:", "pong from the cafe")).toBeUndefined();
    expect(await check(steps, "the response contains:", "the cafe")).toBeUndefined();
  });

  it("keeps a doc string tagged with another media type as text", async () => {
    const { steps } = answering("pong", "text/plain");
    expect(await check(steps, "the response matches:", "pong", "text/plain")).toBeUndefined();
    expect(await check(steps, "the response matches:", "pong", "text")).toBeUndefined();
  });

  it("still reads a doc string tagged json as JSON, and refuses invalid JSON", async () => {
    const { steps } = answering(true);
    expect(await check(steps, "the response matches:", "true", "json")).toBeUndefined();
    const error = await check(steps, "the response matches:", "{ nope", "json");
    expect(error?.message).toMatch(/AM4505.*invalid JSON/);
  });

  it("still refuses untagged text that opens like an object but is not JSON", async () => {
    const { steps } = answering({ a: 1 });
    const error = await check(steps, "the response matches:", "{ nope");
    expect(error?.message).toMatch(/AM4505.*invalid JSON/);
  });

  it("says the doc string was read as text when text fails against a JSON body", async () => {
    const { steps } = answering(true);
    const tagged = await check(steps, "the response matches:", "true", "text");
    expect(tagged?.message).toContain("the doc string was read as text");
    expect(tagged?.message).toContain('"""json');

    const untagged = await check(steps, "the response matches:", "yes");
    expect(untagged?.message).toContain("the doc string was read as text");
  });

  it("does not say it when the doc string was read as JSON", async () => {
    const failure = await check(answering(true).steps, "the response matches:", "false");
    expect(failure?.message).toContain("body must match expected payload");
    expect(failure?.message).not.toContain("read as text");
  });

  it("does not say it when the body is text", async () => {
    const failure = await check(answering("pong", "text/plain").steps, "the response matches:", "ping");
    expect(failure?.message).toContain("body must match expected payload");
    expect(failure?.message).not.toContain("read as text");
  });
});

describe("an untagged doc string as a request body", () => {
  it.each(["true", "42", "null", "hello"])("is sent as written: %s", async (content) => {
    const { steps, requests } = answering({});
    const raw = {};
    setStepDocstringInfo(raw, { content });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/answer");
    expect(requests[0]?.data).toBe(content);
  });

  it("still parses an untagged object body", async () => {
    const { steps, requests } = answering({});
    const raw = {};
    setStepDocstringInfo(raw, { content: '{ "a": 1 }' });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/answer");
    expect(requests[0]?.data).toEqual({ a: 1 });
  });
});
