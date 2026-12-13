import { describe, expect, it } from "vitest";

import { toViewError, type ErrorViewContext } from "../error.js";
import { createRelativiser, fileUrlToPath, locationOfSourceRef, parseSourceRef, toPosix } from "../location.js";
import { Script, picklesOf } from "../../__tests__/script.js";
import { reduce } from "./capture.js";

describe("paths in a view", () => {
  it("writes a file relative to the root, with forward slashes, when it is inside it", () => {
    const relative = createRelativiser("/repo/app/");
    expect(relative("/repo/app/src/a.ts")).toBe("src/a.ts");
    expect(relative("/repo/other/a.ts")).toBe("/repo/other/a.ts");
    expect(relative("/repo/application/a.ts")).toBe("/repo/application/a.ts");
  });

  it("compares a Windows drive without regard to case, and converts back slashes", () => {
    const relative = createRelativiser("C:\\Repo\\app");
    expect(relative("c:\\repo\\app\\src\\a.ts")).toBe("src/a.ts");
    expect(relative("D:\\x\\a.ts")).toBe("D:/x/a.ts");
    expect(toPosix("a\\b")).toBe("a/b");
  });

  it("leaves a file as it is without a root", () => {
    expect(createRelativiser(undefined)("src\\a.ts")).toBe("src/a.ts");
    expect(createRelativiser("")("/a.ts")).toBe("/a.ts");
  });

  it("reads a file URL, including a Windows one and one that cannot be decoded", () => {
    expect(fileUrlToPath("/plain/path.ts")).toBe("/plain/path.ts");
    expect(fileUrlToPath("file:///repo/a%20b.ts")).toBe("/repo/a b.ts");
    expect(fileUrlToPath("file:///C:/repo/a.ts")).toBe("C:/repo/a.ts");
    expect(fileUrlToPath("file:///repo/%E0%A4%A.ts")).toBe("/repo/%E0%A4%A.ts");
  });

  it("reads file, line and column from a source reference", () => {
    expect(parseSourceRef(undefined)).toBeUndefined();
    expect(parseSourceRef("")).toBeUndefined();
    expect(parseSourceRef("a.ts")).toEqual({ file: "a.ts" });
    expect(parseSourceRef("a.ts:4")).toEqual({ file: "a.ts", line: 4 });
    expect(parseSourceRef("C:\\a.ts:4:9")).toEqual({ file: "C:\\a.ts", line: 4, column: 9 });
    expect(locationOfSourceRef("a.ts", (file) => file)).toBeUndefined();
    expect(locationOfSourceRef("a.ts:4", (file) => `rel/${file}`)).toEqual({ file: "rel/a.ts", line: 4 });
  });
});

describe("a thrown value in a view", () => {
  const context: ErrorViewContext = {
    relative: (file) => file,
    redact: (text) => text,
    isFrameworkFile: (file) => file.startsWith("node:"),
  };

  it("survives a value that cannot be turned into text", () => {
    const hostile = { toString: () => { throw new Error("no"); } };
    expect(toViewError(hostile, context).message).toBe("");
    expect(toViewError(Symbol("s"), context)).toEqual({ name: "Error", message: "Symbol(s)", frames: [] });
    expect(toViewError(null, context).message).toBe("null");
  });

  it("names an error with no name, no stack and a message that is not text", () => {
    expect(toViewError({ name: "", message: 42 }, context)).toEqual({ name: "Error", message: "42", frames: [] });
  });

  it("keeps a frame that names no line as the framework's, and reads a frame with no function", () => {
    const error = new Error("x");
    error.stack = "Error: x\n    at node:fs\n    at /a/b.ts:3:4\n    at async /a/c.ts:5:6\n    garbage";
    const frames = toViewError(error, context).frames;
    expect(frames.map((frame) => frame.text)).toEqual(["at node:fs", "at /a/b.ts:3:4", "at async /a/c.ts:5:6"]);
    expect(frames.map((frame) => frame.framework)).toEqual([true, false, false]);
  });

  it("reads a frame whose column is missing", () => {
    const error = new Error("x");
    error.stack = "Error: x\n    at run (/a/b.ts:3)";
    expect(toViewError(error, context).location).toEqual({ file: "/a/b.ts", line: 3 });
  });

  it("does not mistake a diagnostic-looking code of another shape for one", () => {
    expect(toViewError(Object.assign(new Error("x"), { code: "ENOENT" }), context).code).toBeUndefined();
  });
});

describe("events that arrive out of the usual order", () => {
  const pickle = (source: string) => {
    const found = picklesOf("features/a.feature", source)[0];
    if (!found) {
      throw new Error("no pickle");
    }
    return found;
  };
  const SOURCE = "Feature: F\n\n  Scenario: S\n    Given a\n    When b\n";

  it("makes an item of a step that completes without having started, and of one that never completes", async () => {
    const script = new Script(pickle(SOURCE));
    script.scenarioStarted();
    script.step(0);
    const [completedOnly] = script.events.slice(-1);
    const [startedOnly] = script.events.slice(-2, -1);
    if (!completedOnly || !startedOnly) {
      throw new Error("no events");
    }
    const events = [
      ...script.events.slice(0, 1),
      completedOnly,
      startedOnly,
    ];
    script.scenarioCompleted({ status: "failed", outcome: { status: "failed", attempts: 1 } });
    const [view] = await reduce([...events, ...script.events.slice(-1)]);
    expect(view?.attempts[0]?.items.map((item) => item.status)).toEqual(["passed", "running", "skipped"]);
  });

  it("ignores a hook that completes without having started, and an attachment with no owner and no log type", async () => {
    const script = new Script(pickle(SOURCE));
    script
      .scenarioStarted()
      .hook("afterScenario", { hookId: "h" })
      .attach("x", "image/png", {})
      .scenarioCompleted({ status: "passed", outcome: { status: "passed", attempts: 1 } });
    const completedHook = script.events.filter((event) => event.type === "hook.completed");
    const withoutStart = script.events.filter((event) => event.type !== "hook.started");
    expect(completedHook).toHaveLength(1);
    const [view] = await reduce(withoutStart);
    expect(view?.attempts[0]?.items).toEqual([]);
  });

  it("reads a log entry in base64, and one made in a hook", async () => {
    const script = new Script(pickle(SOURCE));
    script
      .scenarioStarted()
      .hook("beforeScenario", {
        hookId: "h",
        name: "warm up",
        during: () => {
          script.attach("from hook", "text/x.cucumber.log+plain", { hook: { kind: "beforeScenario", hookId: "h" } });
        },
      })
      .step(0, {}, () => {
        script.attach(Buffer.from("héllo ✓").toString("base64"), "text/x.cucumber.log+plain", {
          step: 0,
          encoding: "base64",
        });
      })
      .skipped(1)
      .scenarioCompleted({ status: "passed", outcome: { status: "passed", attempts: 1 } });
    const [view] = await reduce(script.events);
    const items = view?.attempts[0]?.items ?? [];
    expect(items[0]?.logs.map((entry) => entry.text)).toEqual(["from hook"]);
    expect(items[1]?.logs.map((entry) => entry.text)).toEqual(["héllo ✓"]);
  });

  it("ends a scenario that completes without ever starting, with a status taken from its outcome", async () => {
    const script = new Script(pickle(SOURCE));
    script.scenarioCompleted({ outcome: { status: "skipped", attempts: 0 } });
    const [view] = await reduce(script.events);
    expect(view?.attempts[0]?.status).toBe("skipped");
    expect(view?.location).toBeDefined();
  });

  it("writes no outcome for an example whose completed event has none, and a scenario with the default status", async () => {
    const script = new Script(pickle(SOURCE));
    script.scenarioStarted().scenarioCompleted({ outcome: { status: "passed", attempts: 1 } });
    const events = script.events.map((event) => (event.type === "scenario.completed" ? { ...event, metadata: { outcome: { status: "passed" as const, attempts: 1 } } } : event));
    const [view] = await reduce(events, { root: "/nowhere" });
    expect(view?.attempts[0]?.status).toBe("passed");
    const exampleCompleted = { ...script.events[0], type: "example.completed" as const } as never;
    expect(await reduce([exampleCompleted])).toEqual([]);
  });

  it("falls back to the English keywords and puts an outline without example events under its own heading", async () => {
    const outline = picklesOf(
      "features/o.feature",
      "Feature: F\n\n  Scenario Outline: O <x>\n    Given a <x>\n\n    Examples:\n      | x |\n      | 1 |\n"
    )[0];
    if (!outline) {
      throw new Error("no pickle");
    }
    const bare = {
      ...outline,
      feature: { id: outline.feature.id, name: "F", location: { line: 1, column: 1 }, tags: [] },
      scenario: { ...outline.scenario },
    };
    const script = new Script(bare);
    script.scenarioStarted().scenarioCompleted({ status: "passed", outcome: { status: "passed", attempts: 1 } });
    const [view] = await reduce(script.events);
    expect(view?.feature.keyword).toBe("Feature");
    expect(view?.outline).toEqual({ keyword: "Scenario Outline", name: "O <x>" });
    expect(view?.example).toBeUndefined();
  });
});

describe("paths that are hostile to a regular expression", () => {
  it("handles a root made of a hundred thousand slashes in a moment", () => {
    const started = Date.now();
    const relative = createRelativiser(`${"/".repeat(100_000)}a`);
    expect(relative("/x/y.ts")).toBe("/x/y.ts");
    const trailing = createRelativiser(`/repo${"/".repeat(100_000)}`);
    expect(trailing("/repo/src/a.ts")).toBe("src/a.ts");
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("reads a source reference with many colons in a moment", () => {
    const started = Date.now();
    expect(parseSourceRef(`${":1".repeat(50_000)}`)?.line).toBe(1);
    expect(Date.now() - started).toBeLessThan(500);
  });
});
