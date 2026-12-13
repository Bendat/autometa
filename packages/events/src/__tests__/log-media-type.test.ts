import { describe, expect, it } from "vitest";

import { LOG_MEDIA_TYPE, logMediaType, readLogEntry } from "../log.js";

describe("logMediaType", () => {
  it("writes Cucumber's own log type, bare, for the log API at info", () => {
    expect(logMediaType({ level: "info", source: "log" })).toBe("text/x.cucumber.log+plain");
    expect(logMediaType({})).toBe(LOG_MEDIA_TYPE);
    expect(LOG_MEDIA_TYPE).toBe("text/x.cucumber.log+plain");
  });

  it("writes a parameter only where the entry differs from Cucumber's meaning of a log line", () => {
    expect(logMediaType({ level: "warn", source: "log" })).toBe("text/x.cucumber.log+plain;level=warn");
    expect(logMediaType({ level: "info", source: "console" })).toBe("text/x.cucumber.log+plain;source=console");
    expect(logMediaType({ level: "warn", source: "console" })).toBe(
      "text/x.cucumber.log+plain;level=warn;source=console"
    );
    expect(logMediaType({ level: "error", source: "console" })).toBe(
      "text/x.cucumber.log+plain;level=error;source=console"
    );
    expect(logMediaType({ level: "debug" })).toBe("text/x.cucumber.log+plain;level=debug");
  });
});

describe("readLogEntry", () => {
  it("round-trips each form", () => {
    const body = "placed order 201";
    for (const entry of [
      { level: "info", source: "log" },
      { level: "debug", source: "log" },
      { level: "warn", source: "log" },
      { level: "error", source: "log" },
      { level: "info", source: "console" },
      { level: "warn", source: "console" },
      { level: "error", source: "console" },
      { level: "debug", source: "console" },
    ] as const) {
      expect(readLogEntry({ mediaType: logMediaType(entry), body })).toEqual({ ...entry, text: body });
    }
  });

  it("answers undefined for anything that is not a log entry", () => {
    expect(readLogEntry({ mediaType: "text/plain", body: "x" })).toBeUndefined();
    expect(readLogEntry({ mediaType: "application/json", body: "{}" })).toBeUndefined();
    expect(readLogEntry({ mediaType: "text/x.cucumber.log+plainer", body: "x" })).toBeUndefined();
  });

  it("compares the base type and reads parameters in any order, with spaces and any case", () => {
    expect(readLogEntry({ mediaType: "TEXT/X.CUCUMBER.LOG+PLAIN; source=console; level=warn", body: "b" })).toEqual({
      level: "warn",
      source: "console",
      text: "b",
    });
  });

  it("reads an unknown level or source as the default, so a newer writer's entry still shows", () => {
    expect(readLogEntry({ mediaType: "text/x.cucumber.log+plain;level=trace;source=sidecar", body: "b" })).toEqual({
      level: "info",
      source: "log",
      text: "b",
    });
  });
});
