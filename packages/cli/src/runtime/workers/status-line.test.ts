import { stripVTControlCharacters } from "node:util";

import { describe, expect, it, vi } from "vitest";

import { createStatusLine, formatStatus, statusLineWanted, type StatusSnapshot, type StatusStream } from "./status-line";

const snapshot = (more: Partial<StatusSnapshot> = {}): StatusSnapshot => ({
  started: 3,
  total: 18,
  workers: 4,
  passed: 31,
  failed: 1,
  running: ["orders.feature", "bills.feature", "tabs.feature"],
  ...more,
});

const plain = (text: string): string => stripVTControlCharacters(text);

describe("formatStatus: the one live line of a run with workers (D-148 item 3)", () => {
  it("says how far the run is, on how many workers, what passed and failed, and which files are running", () => {
    expect(plain(formatStatus(snapshot()))).toBe(
      "Running 3 of 18 features on 4 workers · 31 passed · 1 failed · orders.feature, bills.feature, tabs.feature"
    );
  });

  it("leaves out a failed count of 0, so a failure is what shows", () => {
    expect(plain(formatStatus(snapshot({ failed: 0 })))).toBe(
      "Running 3 of 18 features on 4 workers · 31 passed · orders.feature, bills.feature, tabs.feature"
    );
  });

  it("leaves out the files when none is running", () => {
    expect(plain(formatStatus(snapshot({ running: [] })))).toBe("Running 3 of 18 features on 4 workers · 31 passed · 1 failed");
  });

  it("makes the failed count red, and only that, when colour is on", () => {
    const text = formatStatus(snapshot(), { color: true });
    expect(text).toContain("\u001B[31m1 failed\u001B[39m");
    expect(text).not.toContain("\u001B[31m31 passed");
    expect(formatStatus(snapshot(), { color: false })).toBe(plain(formatStatus(snapshot(), { color: false })));
  });

  it("drops the files that do not fit, then says there are more", () => {
    const wide = plain(formatStatus(snapshot(), { columns: 100 }));
    expect(wide).toBe("Running 3 of 18 features on 4 workers · 31 passed · 1 failed · orders.feature, bills.feature, …");
    expect(wide.length).toBeLessThanOrEqual(99);
  });

  it("drops every file before it cuts the counts", () => {
    const narrow = plain(formatStatus(snapshot(), { columns: 70 }));
    expect(narrow).toBe("Running 3 of 18 features on 4 workers · 31 passed · 1 failed");
  });

  it("cuts the line itself when even the counts do not fit, so it never wraps", () => {
    const tiny = plain(formatStatus(snapshot(), { columns: 20 }));
    expect(tiny.length).toBeLessThanOrEqual(19);
    expect(tiny.startsWith("Running 3 of 18")).toBe(true);
  });
});

describe("statusLineWanted: only on a terminal", () => {
  const stream = (isTTY: boolean | undefined): StatusStream => ({ write: () => true, isTTY });

  it("is wanted on a terminal", () => {
    expect(statusLineWanted(stream(true), {})).toBe(true);
  });

  it("is not wanted when output is a pipe or a file", () => {
    expect(statusLineWanted(stream(false), {})).toBe(false);
    expect(statusLineWanted(stream(undefined), {})).toBe(false);
  });

  it("is not wanted on a dumb terminal or in CI", () => {
    expect(statusLineWanted(stream(true), { TERM: "dumb" })).toBe(false);
    expect(statusLineWanted(stream(true), { CI: "true" })).toBe(false);
  });
});

/** A terminal that understands what the status line writes: text, `\n`, `\r` and erase-line. */
const terminal = (columns = 120): { readonly stream: StatusStream & { readonly raw: string[] }; screen(): string[] } => {
  const lines: string[] = [""];
  let cursor = 0;
  const raw: string[] = [];
  const put = (text: string): void => {
    for (let at = 0; at < text.length; at += 1) {
      const rest = text.slice(at);
      if (rest.startsWith("\u001B[2K")) {
        lines[lines.length - 1] = "";
        at += 3;
      } else if (text[at] === "\r") {
        cursor = 0;
      } else if (text[at] === "\n") {
        lines.push("");
        cursor = 0;
      } else {
        const line = lines[lines.length - 1] ?? "";
        lines[lines.length - 1] = line.slice(0, cursor) + (text[at] ?? "") + line.slice(cursor + 1);
        cursor += 1;
      }
    }
  };
  const stream = {
    raw,
    columns,
    isTTY: true,
    write(chunk: string | Uint8Array, ...rest: unknown[]): boolean {
      const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      raw.push(text);
      put(text);
      const done = rest.find((entry) => typeof entry === "function") as (() => void) | undefined;
      done?.();
      return true;
    },
  };
  return { stream, screen: () => lines.map(plain) };
};

describe("createStatusLine: redrawn in place below the output", () => {
  it("draws the line when it is made, and again when it is refreshed, in the same place", () => {
    const { stream, screen } = terminal();
    let current = snapshot();
    const line = createStatusLine({ streams: [stream], snapshot: () => current, intervalMs: 0 });
    expect(screen()).toEqual([plain(formatStatus(snapshot()))]);
    current = snapshot({ started: 4, passed: 40 });
    line.refresh();
    expect(screen()).toEqual([plain(formatStatus(snapshot({ started: 4, passed: 40 })))]);
    line.stop();
  });

  it("writes a line above itself: the output stays, the status line stays last", () => {
    const { stream, screen } = terminal();
    const line = createStatusLine({ streams: [stream], snapshot: () => snapshot(), intervalMs: 0 });
    stream.write("Feature: Orders\n");
    stream.write("  ✓ Scenario: A flat white is ordered (41 ms)\n");
    expect(screen()).toEqual(["Feature: Orders", "  ✓ Scenario: A flat white is ordered (41 ms)", plain(formatStatus(snapshot()))]);
    line.stop();
  });

  it("waits for the end of a line before it draws again, so it never lands in the middle of one", () => {
    const { stream, screen } = terminal();
    const line = createStatusLine({ streams: [stream], snapshot: () => snapshot(), intervalMs: 0 });
    stream.write("listening on ");
    expect(screen()).toEqual(["listening on "]);
    line.refresh();
    expect(screen()).toEqual(["listening on "]);
    stream.write("4010\n");
    expect(screen()).toEqual(["listening on 4010", plain(formatStatus(snapshot()))]);
    line.stop();
  });

  it("reads a chunk of bytes as the text it is", () => {
    const { stream, screen } = terminal();
    const line = createStatusLine({ streams: [stream], snapshot: () => snapshot(), intervalMs: 0 });
    stream.write(Buffer.from("café\n", "utf8"));
    expect(screen()).toEqual(["café", plain(formatStatus(snapshot()))]);
    line.stop();
  });

  it("keeps the callback and encoding a write was given", () => {
    const { stream } = terminal();
    const line = createStatusLine({ streams: [stream], snapshot: () => snapshot(), intervalMs: 0 });
    const done = vi.fn();
    stream.write("a\n", done);
    stream.write("b\n", "utf8", done);
    expect(done).toHaveBeenCalledTimes(2);
    line.stop();
  });

  it("clears the line and gives the stream back when it stops", () => {
    const { stream, screen } = terminal();
    const original = stream.write;
    const line = createStatusLine({ streams: [stream], snapshot: () => snapshot(), intervalMs: 0 });
    expect(stream.write).not.toBe(original);
    stream.write("done\n");
    line.stop();
    expect(stream.write).toBe(original);
    expect(screen()).toEqual(["done", ""]);
    stream.write("Environment: default | Total: 2\n");
    expect(screen()).toEqual(["done", "Environment: default | Total: 2", ""]);
    // Stopping twice, or refreshing after, writes nothing.
    line.refresh();
    line.stop();
    expect(screen()).toEqual(["done", "Environment: default | Total: 2", ""]);
  });

  it("clears the line for what any of its streams writes, and draws on the first", () => {
    const out = terminal();
    const err = { isTTY: true, columns: 120, write: (chunk: string | Uint8Array, ..._rest: unknown[]): boolean => (out.stream.write(chunk), true) };
    const line = createStatusLine({ streams: [out.stream, err], snapshot: () => snapshot(), intervalMs: 0 });
    err.write("[2] a warning\n");
    expect(out.screen()).toEqual(["[2] a warning", plain(formatStatus(snapshot()))]);
    line.stop();
  });

  it("redraws on its own, to follow the counts when nothing is written", () => {
    vi.useFakeTimers();
    try {
      const { stream, screen } = terminal();
      let current = snapshot({ passed: 1 });
      const line = createStatusLine({ streams: [stream], snapshot: () => current, intervalMs: 100 });
      current = snapshot({ passed: 2 });
      vi.advanceTimersByTime(150);
      expect(screen()).toEqual([plain(formatStatus(snapshot({ passed: 2 })))]);
      line.stop();
      current = snapshot({ passed: 3 });
      vi.advanceTimersByTime(500);
      expect(screen()).toEqual([""]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does nothing when it is not wanted: nothing drawn, the stream untouched", () => {
    const { stream, screen } = terminal();
    const original = stream.write;
    const line = createStatusLine({ streams: [stream], snapshot: () => snapshot(), intervalMs: 0, enabled: false });
    expect(stream.write).toBe(original);
    stream.write("a\n");
    line.refresh();
    line.stop();
    expect(screen()).toEqual(["a", ""]);
  });

  it("fits the line to the terminal's width", () => {
    const { stream, screen } = terminal(60);
    const line = createStatusLine({ streams: [stream], snapshot: () => snapshot(), intervalMs: 0 });
    expect(screen()[0]?.length).toBeLessThanOrEqual(59);
    line.stop();
  });
});
