import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { IdGenerator } from "@cucumber/messages";
import { getEventDispatcher, resetEventBus } from "@autometa/events";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  MemorySink,
  NdjsonFileSink,
  createMeta,
  detectMeta,
  parseNdjson,
  startMessagesFormatter,
} from "../index.js";
import { META } from "./fixtures.js";
import { Script, picklesOf } from "./script.js";

const SOURCE = `Feature: Ordering coffee
  Scenario: Order a single espresso
    Given the coffee bar is open
    When I order 1 espresso
`;
const URI = "features/ordering.feature";

async function dispatchAll(script: Script): Promise<void> {
  const dispatcher = getEventDispatcher();
  for (const event of script.events) {
    await dispatcher.dispatch(event);
  }
}

describe("startMessagesFormatter", () => {
  let folder: string;

  beforeEach(() => {
    resetEventBus();
    folder = mkdtempSync(join(tmpdir(), "autometa-messages-"));
  });

  afterEach(() => {
    resetEventBus();
    rmSync(folder, { recursive: true, force: true });
  });

  it("writes the stream to a file as the events arrive, and finishes it", async () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const path = join(folder, "reports", "run.ndjson");
    const sink = new NdjsonFileSink(path);
    let now = 1_700_000_000_000;
    const formatter = startMessagesFormatter({
      sink,
      meta: META,
      readSource: () => SOURCE,
      newId: IdGenerator.incrementing(),
      features: [URI],
      now: () => (now += 5),
    });

    await dispatchAll(
      new Script(pickle!).featureStarted().scenarioStarted().step(0).step(1).scenarioCompleted({ status: "passed" }).featureCompleted()
    );
    // A finished scenario is already in the file before the run ends.
    const midway = parseNdjson(readFileSync(path, "utf8")).map((e) => Object.keys(e)[0]);
    expect(midway).toContain("testCaseFinished");
    expect(midway).not.toContain("testRunFinished");

    formatter.finish({ success: true });
    formatter.finish({ success: true });

    const written = parseNdjson(readFileSync(path, "utf8"));
    expect(written[0]?.meta).toEqual(META);
    expect(written.at(-1)?.testRunFinished).toMatchObject({ success: true });
    expect(written.filter((e) => e.testRunFinished)).toHaveLength(1);
  });

  it("stops listening once finished", async () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const sink = new MemorySink();
    const formatter = startMessagesFormatter({ sink, meta: META, readSource: () => SOURCE });
    formatter.finish({ success: false, message: "stopped" });
    const count = sink.envelopes.length;

    await dispatchAll(new Script(pickle!).featureStarted().scenarioStarted().scenarioCompleted({ status: "passed" }));

    expect(sink.envelopes).toHaveLength(count);
    expect(sink.envelopes.at(-1)?.testRunFinished).toMatchObject({ success: false, message: "stopped" });
  });

  it("starts with the definitions it is given", () => {
    const sink = new MemorySink();
    startMessagesFormatter({
      sink,
      meta: META,
      readSource: () => undefined,
      catalogue: { steps: [{ id: "d", expression: "x" }] },
    }).finish({ success: true });
    expect(sink.envelopes.map((e) => Object.keys(e)[0])).toEqual([
      "meta",
      "stepDefinition",
      "testRunStarted",
      "testRunFinished",
    ]);
  });
});

describe("NdjsonFileSink", () => {
  it("replaces an existing file, ignores empty writes and closes once", () => {
    const folder = mkdtempSync(join(tmpdir(), "autometa-messages-"));
    try {
      const path = join(folder, "run.ndjson");
      const first = new NdjsonFileSink(path);
      first.write([{ meta: META }]);
      first.close();
      const second = new NdjsonFileSink(path);
      second.write([]);
      second.write([{ testRunStarted: { timestamp: { seconds: 1, nanos: 0 } } }]);
      second.close();
      second.close();
      second.write([{ meta: META }]);
      expect(readFileSync(path, "utf8")).toBe('{"testRunStarted":{"timestamp":{"seconds":1,"nanos":0}}}\n');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("meta", () => {
  it("builds the meta message from values, and from the running process", () => {
    expect(META).toMatchObject({
      implementation: { name: "autometa", version: "1.0.0-test" },
      runtime: { name: "node.js", version: "22.0.0" },
      os: { name: "linux", version: "6.0.0" },
      cpu: { name: "x64" },
    });
    expect(createMeta({ implementationVersion: "1", runtimeVersion: "2", osName: "os", cpuName: "cpu" }).os).toEqual({ name: "os" });
    const detected = detectMeta("1.2.3");
    expect(detected.implementation.version).toBe("1.2.3");
    expect(detected.runtime.version).toBe(process.versions.node);
    expect(detected.protocolVersion).toMatch(/^\d+\.\d+\.\d+/);
  });
});
