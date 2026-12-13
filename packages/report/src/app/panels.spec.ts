import { beforeEach, describe, expect, it, vi } from "vitest";

import { PANEL_GLOBAL } from "../panels/module.js";
import type { EmbeddedPanel } from "../panels/types.js";
import {
  exchangeNotes,
  loadEmbeddedPanels,
  panelApi,
  panelProblems,
  panels,
  registerExchangeNote,
  registerPanel,
} from "./panels.js";

beforeEach(() => {
  panels.value = [];
  exchangeNotes.value = [];
  panelProblems.value = [];
});

/** A panel module as the report file carries it: a script that evaluates to the module's exports. */
const script = (module: string): EmbeddedPanel => ({
  file: "report/x.mjs",
  code: `var ${PANEL_GLOBAL} = (() => { const m = ${module}; return { default: m }; })();`,
});

const define = (id: string, level = "run", extra = {}): never =>
  ({ id, level, title: id, render: () => id, ...extra } as never);

describe("registerPanel", () => {
  it("keeps panels in the order they were registered", () => {
    registerPanel(define("a"));
    registerPanel(define("b"));
    registerPanel(define("c", "node"));
    expect(panels.value.map((panel) => `${panel.level}:${panel.id}`)).toEqual([
      "run:a",
      "run:b",
      "node:c",
    ]);
  });

  it("replaces a panel registered again under the same id and level, in its place", () => {
    registerPanel(define("a"));
    registerPanel(define("b"));
    registerPanel(define("a", "run", { title: "A again" }));
    registerPanel(define("a", "node"));
    expect(panels.value.map((panel) => `${panel.level}:${panel.id}:${panel.title}`)).toEqual([
      "run:a:A again",
      "run:b:b",
      "node:a:a",
    ]);
  });

  it("refuses a definition that is malformed, and says which part", () => {
    expect(() => registerPanel(define("", "run"))).toThrowError(/id must be a non-empty string/);
    expect(() => registerPanel(define("a", "page"))).toThrowError(/level must be one of run, node, feature, scenario/);
    expect(() => registerPanel(define("a", "run", { title: "" }))).toThrowError(/title must be/);
    expect(() => registerPanel(define("a", "run", { render: undefined }))).toThrowError(/render must be a function/);
    expect(() => registerPanel(define("a", "run", { when: true }))).toThrowError(/when must be a function/);
    expect(() => registerPanel(define("a", "run", { badge: 3 }))).toThrowError(/badge must be a function/);
    expect(() => registerPanel(null as never)).toThrowError(/expected a definition object/);
    expect(panels.value).toEqual([]);
  });
});

describe("registerExchangeNote", () => {
  it("adds a note, and refuses what is not a function", () => {
    const note = (): null => null;
    registerExchangeNote(note);
    expect(exchangeNotes.value).toEqual([note]);
    expect(() => registerExchangeNote("text" as never)).toThrowError(/expected a function/);
  });
});

describe("the API a module is handed", () => {
  it("is version 1, with the registrations, an element factory and the hooks", () => {
    expect(panelApi.version).toBe(1);
    expect(panelApi.registerPanel).toBe(registerPanel);
    expect(panelApi.registerExchangeNote).toBe(registerExchangeNote);
    expect(panelApi.h("p", null, "text")).toMatchObject({ type: "p" });
    expect(Object.keys(panelApi.hooks).sort()).toEqual([
      "useCallback",
      "useEffect",
      "useMemo",
      "useRef",
      "useState",
    ]);
  });
});

describe("loadEmbeddedPanels", () => {
  it("runs each module's register with the API, in order", () => {
    loadEmbeddedPanels([
      script(`{ apiVersion: 1, register(api) { api.registerPanel({ id: "one", level: "run", title: "One", render: () => "1" }); } }`),
      script(`{ apiVersion: 1, register(api) { api.registerPanel({ id: "two", level: "node", title: "Two", render: () => "2" }); } }`),
    ]);
    expect(panels.value.map((panel) => panel.id)).toEqual(["one", "two"]);
    expect(panelProblems.value).toEqual([]);
  });

  it("refuses a module that declares a version the report does not offer, says so, and still runs the others", () => {
    loadEmbeddedPanels([
      script(`{ apiVersion: 2, register() { throw new Error("must not run"); } }`),
      script(`{ apiVersion: 1, register(api) { api.registerPanel({ id: "ok", level: "run", title: "Ok", render: () => "ok" }); } }`),
    ]);
    expect(panels.value.map((panel) => panel.id)).toEqual(["ok"]);
    expect(panelProblems.value).toEqual([
      expect.stringMatching(/^AM3411: report\/x\.mjs was written for panel API version 2.*offers version 1/),
    ]);
  });

  it("reports a module that throws while it registers, and a script that does not run, and carries on", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    loadEmbeddedPanels([
      script(`{ apiVersion: 1, register() { throw new Error("no luck"); } }`),
      { file: "report/bad.mjs", code: "this is not a script" },
      script(`{ apiVersion: 1, register(api) { api.registerPanel({ id: "ok", level: "run", title: "Ok", render: () => "ok" }); } }`),
      script(`{ apiVersion: 1, register(api) { api.registerPanel({ id: "", level: "run", title: "x", render: () => "x" }); } }`),
    ]);
    error.mockRestore();
    expect(panels.value.map((panel) => panel.id)).toEqual(["ok"]);
    expect(panelProblems.value).toHaveLength(3);
    expect(panelProblems.value[0]).toBe("AM3410: report/x.mjs could not be loaded: no luck");
    expect(panelProblems.value[1]).toMatch(/^AM3410: report\/bad\.mjs could not be loaded:/);
    expect(panelProblems.value[2]).toMatch(/registerPanel: id must be a non-empty string/);
  });

  it("has no problems for a report with no panel modules", () => {
    loadEmbeddedPanels([]);
    expect(panelProblems.value).toEqual([]);
  });
});
