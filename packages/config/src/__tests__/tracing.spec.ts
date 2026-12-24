import { describe, expect, it } from "vitest";

import { defineConfig } from "../config";
import { findUnknownConfigKeys } from "../unknown-keys";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

describe("tracing", () => {
  it("is not set unless the config sets it, so no header is added", () => {
    expect(defineConfig({ default: base }).resolve().config.tracing).toBeUndefined();
  });

  it("takes every key", () => {
    const tracing = { propagate: true, sample: 0.25, baggage: true, link: "https://traces.example/trace/{traceId}" };
    expect(defineConfig({ default: { ...base, tracing } }).resolve().config.tracing).toEqual(tracing);
  });

  it.each([true, false, {}, { endpoint: "http://localhost:4318/v1/traces", headers: { "x-team": "orders" } }])(
    "takes export: %j",
    (value) => {
      expect(defineConfig({ default: { ...base, tracing: { export: value } } }).resolve().config.tracing?.export).toEqual(value);
    }
  );

  it("refuses an export endpoint that is not an http URL", () => {
    expect(() => defineConfig({ default: { ...base, tracing: { export: { endpoint: "collector:4318" } } } })).toThrow(
      /tracing\.export\.endpoint takes an http or https URL/
    );
  });

  it("reports a misspelt export key", () => {
    const found = findUnknownConfigKeys({ default: { ...base, tracing: { export: { endpont: "http://x" } } } });
    expect(found.map((key) => key.path)).toEqual(["default.tracing.export.endpont"]);
  });

  it.each([
    { otlp: { url: "http://localhost:16686/api/v3/traces/{traceId}", headers: { "x-team": "orders" } } },
    { use: "./traces/backend.ts", options: { api: "https://traces.example" } },
  ])("takes source: %j", (source) => {
    const tracing = { source, attributes: ["app.tenant.tier"], logs: true };
    expect(defineConfig({ default: { ...base, tracing } }).resolve().config.tracing).toEqual(tracing);
  });

  it.each([
    ["a url with no place for the id", { otlp: { url: "http://localhost:16686/api/v3/traces" } }],
    ["a url that is not http", { otlp: { url: "file:///{traceId}" } }],
    ["both kinds at once", { otlp: { url: "http://x/{traceId}" }, use: "./backend.ts" }],
    ["a misspelt key", { otlp: { url: "http://x/{traceId}", header: {} } }],
    ["no module name", { use: "" }],
  ])("refuses a source with %s", (_, source) => {
    expect(() => defineConfig({ default: { ...base, tracing: { source: source as never } } }).resolve()).toThrow();
  });

  it("refuses an empty attribute name", () => {
    expect(() => defineConfig({ default: { ...base, tracing: { attributes: [""] } } })).toThrow(
      /tracing\.attributes takes attribute names/
    );
  });

  it("merges an environment's keys over the default's", () => {
    const config = defineConfig({
      default: { ...base, tracing: { sample: 0.5, link: "http://localhost:16686/trace/{traceId}" } },
      environments: { staging: { tracing: { propagate: true, sample: 1 } } },
    });
    expect(config.resolve({ environment: "staging" }).config.tracing).toEqual({
      propagate: true,
      sample: 1,
      link: "http://localhost:16686/trace/{traceId}",
    });
    expect(config.resolve().config.tracing).toEqual({ sample: 0.5, link: "http://localhost:16686/trace/{traceId}" });
  });

  it.each([-0.1, 1.5])("refuses a sample of %s", (sample) => {
    expect(() => defineConfig({ default: { ...base, tracing: { sample } } })).toThrow(/between 0 and 1/);
  });

  it.each(["https://traces.example/trace", "javascript:alert('{traceId}')", "traces.example/{traceId}"])(
    "refuses the link %s",
    (link) => {
      expect(() => defineConfig({ default: { ...base, tracing: { link } } })).toThrow(/http or https URL holding \{traceId\}/);
    }
  );

  it("reports a misspelt key", () => {
    const found = findUnknownConfigKeys({ default: { ...base, tracing: { propogate: true } } });
    expect(found.map((key) => key.path)).toEqual(["default.tracing.propogate"]);
  });
});
