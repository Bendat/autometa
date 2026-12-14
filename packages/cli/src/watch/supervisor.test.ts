import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WatchError } from "./errors";
import { createSupervisor, type ChildOutcome, type ChildRun, type SupervisorOptions, type WatchKey } from "./supervisor";
import { createTriggerFilter } from "./triggers";
import type { WatchReport, WatchRequest } from "./protocol";

interface ScriptedRun {
  readonly request: WatchRequest;
  interrupted: number;
  /** Ends the child as `autometa run` would: its report and its exit code. */
  finish(report?: Partial<WatchReport>, exitCode?: number | null): void;
}

const reportOf = (report: Partial<WatchReport> = {}): WatchReport => ({ ran: [], failed: [], nothing: false, ...report });

/**
 * A supervisor with a scripted file watcher, a scripted keyboard and a scripted child: the test writes a file, presses a key or
 * ends a run, and reads what the supervisor asked the child to run.
 */
const scripted = (overrides: Partial<SupervisorOptions> = {}) => {
  const lines: string[] = [];
  const runs: ScriptedRun[] = [];
  let cleared = 0;
  let closed = false;
  let emit: (file: string) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  let press: (key: WatchKey) => void = () => undefined;
  const gone = new Set<string>();

  const supervisor = createSupervisor({
    root: "/project",
    isTrigger: (file) => createTriggerFilter({ root: "/project" })(file) !== undefined,
    watcher: (onChange, onError) => {
      emit = onChange;
      fail = onError;
      return {
        close: () => {
          closed = true;
        },
      };
    },
    run: (request): ChildRun => {
      let end: (outcome: ChildOutcome) => void = () => undefined;
      const done = new Promise<ChildOutcome>((resolve) => {
        end = resolve;
      });
      const run: ScriptedRun = {
        request,
        interrupted: 0,
        finish: (report, exitCode = 0) => end({ exitCode, report: reportOf(report) }),
      };
      runs.push(run);
      return {
        done,
        interrupt: () => {
          run.interrupted += 1;
        },
      };
    },
    keys: {
      on: (handler) => {
        press = handler;
        return () => undefined;
      },
    },
    exists: (file) => !gone.has(file),
    output: {
      line: (text) => {
        lines.push(text);
      },
      clear: () => {
        cleared += 1;
      },
    },
    terminal: true,
    debounceMs: 100,
    ...overrides,
  });

  return {
    supervisor,
    lines,
    runs,
    gone,
    cleared: () => cleared,
    closed: () => closed,
    write: (file: string) => emit(file),
    press: (key: WatchKey) => press(key),
    fail: (error: Error) => fail(error),
  };
};

/** Lets the promise callbacks the supervisor waits on run. */
const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

describe("the watch supervisor (D-152, D-153)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs the whole selection first, and says what it watches for", async () => {
    const t = scripted();
    await settle();

    expect(t.runs).toHaveLength(1);
    expect(t.runs[0]?.request).toEqual({ all: true });
    expect(t.cleared()).toBe(0);

    t.runs[0]?.finish({ ran: ["a.feature", "b.feature"] });
    await settle();
    expect(t.lines.at(-1)).toBe("Watching. a all · f failed · Enter again · q quit");
  });

  it("reruns 100 ms after the last change, once for a burst, with the changed paths", async () => {
    const t = scripted();
    await settle();
    t.runs[0]?.finish({ ran: ["a.feature", "b.feature"] });
    await settle();

    t.write("src/a.steps.ts");
    await vi.advanceTimersByTimeAsync(60);
    t.write("src/a.steps.ts");
    t.write("src/helpers/price.ts");
    await vi.advanceTimersByTimeAsync(99);
    expect(t.runs).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(t.runs).toHaveLength(2);
    expect(t.runs[1]?.request).toEqual({
      changed: { files: ["src/a.steps.ts", "src/helpers/price.ts"], deleted: [] },
    });
  });

  it("names a file that is gone as deleted", async () => {
    const t = scripted();
    await settle();
    t.runs[0]?.finish({ ran: ["a.feature"] });
    await settle();

    t.gone.add("src/old.steps.ts");
    t.write("src/old.steps.ts");
    await vi.advanceTimersByTimeAsync(100);

    expect(t.runs[1]?.request).toEqual({ changed: { files: ["src/old.steps.ts"], deleted: ["src/old.steps.ts"] } });
  });

  it("ignores what is not a trigger", async () => {
    const t = scripted();
    await settle();
    t.runs[0]?.finish({ ran: ["a.feature"] });
    await settle();

    t.write("data/orders.json");
    t.write("node_modules/pkg/index.js");
    t.write("README.md");
    await vi.advanceTimersByTimeAsync(500);

    expect(t.runs).toHaveLength(1);
  });

  it("queues a change that arrives during a run: the run is not cancelled, and one rerun covers everything queued", async () => {
    const t = scripted();
    await settle();
    t.runs[0]?.finish({ ran: ["a.feature", "b.feature"] });
    await settle();

    t.write("src/a.steps.ts");
    await vi.advanceTimersByTimeAsync(100);
    expect(t.runs).toHaveLength(2);

    t.write("src/b.steps.ts");
    await vi.advanceTimersByTimeAsync(100);
    t.write("features/c.feature");
    await vi.advanceTimersByTimeAsync(100);

    expect(t.runs).toHaveLength(2);
    expect(t.runs[1]?.interrupted).toBe(0);
    expect(t.lines.some((line) => /queued/i.test(line))).toBe(true);

    t.runs[1]?.finish({ ran: ["a.feature"] });
    await settle();

    expect(t.runs).toHaveLength(3);
    expect(t.runs[2]?.request).toEqual({
      changed: { files: ["features/c.feature", "src/b.steps.ts"], deleted: [] },
    });
  });

  it("clears the screen before a rerun on a terminal, not before the first run", async () => {
    const t = scripted();
    await settle();
    expect(t.cleared()).toBe(0);
    t.runs[0]?.finish({ ran: ["a.feature"] });
    await settle();

    t.write("src/a.steps.ts");
    await vi.advanceTimersByTimeAsync(100);
    expect(t.cleared()).toBe(1);
  });

  it("draws a rule line between runs when it is not a terminal, and clears nothing", async () => {
    const t = scripted({ terminal: false, keys: undefined });
    await settle();
    t.runs[0]?.finish({ ran: ["a.feature"] });
    await settle();
    expect(t.lines.at(-1)).toBe("Watching for changes. Ctrl-C stops.");

    t.write("src/a.steps.ts");
    await vi.advanceTimersByTimeAsync(100);

    expect(t.cleared()).toBe(0);
    expect(t.lines.some((line) => /^─{10,}$/u.test(line))).toBe(true);
  });

  it("says what triggered the rerun and how many features it covered", async () => {
    const t = scripted();
    await settle();
    t.runs[0]?.finish({ ran: ["a.feature", "b.feature"] });
    await settle();

    t.write("src/groups/api/orders.steps.ts");
    await vi.advanceTimersByTimeAsync(100);
    t.runs[1]?.finish({ ran: ["orders.feature"] });
    await settle();

    expect(t.lines.slice(-2)).toEqual([
      "Changed: src/groups/api/orders.steps.ts (1 feature)",
      "Watching. a all · f failed · Enter again · q quit",
    ]);
  });

  it("shortens a long list of changed files", async () => {
    const t = scripted();
    await settle();
    t.runs[0]?.finish({ ran: ["a.feature"] });
    await settle();

    for (const file of ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]) {
      t.write(`src/${file}`);
    }
    await vi.advanceTimersByTimeAsync(100);
    t.runs[1]?.finish({ ran: ["a.feature", "b.feature"] });
    await settle();

    expect(t.lines.at(-2)).toBe("Changed: src/a.ts, src/b.ts, src/c.ts and 2 more (2 features)");
  });

  it("says nothing was affected, and waits", async () => {
    const t = scripted();
    await settle();
    t.runs[0]?.finish({ ran: ["a.feature"] });
    await settle();

    t.write("src/helpers/orphan.ts");
    await vi.advanceTimersByTimeAsync(100);
    t.runs[1]?.finish({ ran: [], nothing: true });
    await settle();

    expect(t.runs).toHaveLength(2);
    expect(t.lines.at(-1)).toBe("Watching. a all · f failed · Enter again · q quit");
  });

  describe("keys", () => {
    const started = async () => {
      const t = scripted();
      await settle();
      t.runs[0]?.finish({ ran: ["a.feature", "b.feature", "c.feature"], failed: ["b.feature"] });
      await settle();
      return t;
    };

    it("a runs everything", async () => {
      const t = await started();
      t.press("a");
      await settle();
      expect(t.runs[1]?.request).toEqual({ all: true });
    });

    it("f runs the features that failed in the last run", async () => {
      const t = await started();
      t.press("f");
      await settle();
      expect(t.runs[1]?.request).toEqual({ features: ["b.feature"] });
    });

    it("f says so when nothing failed", async () => {
      const t = scripted();
      await settle();
      t.runs[0]?.finish({ ran: ["a.feature"], failed: [] });
      await settle();
      t.press("f");
      await settle();

      expect(t.runs).toHaveLength(1);
      expect(t.lines.at(-1)).toBe("No feature failed in the last run.");
    });

    it("keeps a feature that failed until a run of it passes", async () => {
      const t = await started();
      t.press("a");
      await settle();
      t.runs[1]?.finish({ ran: ["a.feature", "b.feature", "c.feature"], failed: ["c.feature", "b.feature"] });
      await settle();

      t.write("src/c.steps.ts");
      await vi.advanceTimersByTimeAsync(100);
      t.runs[2]?.finish({ ran: ["c.feature"], failed: [] });
      await settle();

      t.press("f");
      await settle();
      expect(t.runs[3]?.request).toEqual({ features: ["b.feature"] });
    });

    it("Enter runs the last set again", async () => {
      const t = await started();
      t.write("src/a.steps.ts");
      await vi.advanceTimersByTimeAsync(100);
      t.runs[1]?.finish({ ran: ["a.feature"] });
      await settle();

      t.press("enter");
      await settle();
      expect(t.runs[2]?.request).toEqual({ features: ["a.feature"] });
    });

    it("Enter after the first run runs everything again", async () => {
      const t = await started();
      t.press("enter");
      await settle();
      expect(t.runs[1]?.request).toEqual({ all: true });
    });

    it("queues a key pressed during a run, and runs it when the run ends", async () => {
      const t = await started();
      t.press("a");
      await settle();
      t.press("f");
      await settle();
      expect(t.runs).toHaveLength(2);

      t.runs[1]?.finish({ ran: ["a.feature", "b.feature", "c.feature"], failed: ["b.feature"] });
      await settle();
      expect(t.runs).toHaveLength(3);
      expect(t.runs[2]?.request).toEqual({ features: ["b.feature"] });
    });

    it("a queued key and a queued change make one run", async () => {
      const t = await started();
      t.press("a");
      await settle();
      t.write("src/a.steps.ts");
      await vi.advanceTimersByTimeAsync(100);
      t.press("f");
      await settle();

      t.runs[1]?.finish({ ran: ["a.feature"], failed: ["b.feature"] });
      await settle();

      expect(t.runs[2]?.request).toEqual({
        changed: { files: ["src/a.steps.ts"], deleted: [] },
        features: ["b.feature"],
      });
    });

    it("q ends the watch with exit code 0 and stops watching", async () => {
      const t = await started();
      t.press("q");
      await expect(t.supervisor.done).resolves.toMatchObject({ exitCode: 0 });
      expect(t.closed()).toBe(true);
    });

    it("q during a run waits for the run, and does not start another", async () => {
      const t = await started();
      t.write("src/a.steps.ts");
      await vi.advanceTimersByTimeAsync(100);
      t.write("src/b.steps.ts");
      await vi.advanceTimersByTimeAsync(100);
      t.press("q");
      await settle();

      expect(t.runs[1]?.interrupted).toBe(0);
      t.runs[1]?.finish({ ran: ["a.feature"] });
      await expect(t.supervisor.done).resolves.toMatchObject({ exitCode: 0 });
      expect(t.runs).toHaveLength(2);
    });
  });

  describe("Ctrl-C", () => {
    it("exits 130 at once when no run is going", async () => {
      const t = scripted();
      await settle();
      t.runs[0]?.finish({ ran: ["a.feature"] });
      await settle();

      t.supervisor.interrupt();
      await expect(t.supervisor.done).resolves.toMatchObject({ exitCode: 130 });
      expect(t.closed()).toBe(true);
    });

    it("tells the running child and exits 130 after it has ended", async () => {
      const t = scripted();
      await settle();

      t.press("interrupt");
      await settle();
      expect(t.runs[0]?.interrupted).toBe(1);

      let result: number | undefined;
      void t.supervisor.done.then((outcome) => {
        result = outcome.exitCode;
      });
      await settle();
      expect(result).toBeUndefined();

      t.runs[0]?.finish({ ran: ["a.feature"] }, 130);
      await settle();
      expect(result).toBe(130);
    });

    it("starts no queued run once it has been interrupted", async () => {
      const t = scripted();
      await settle();
      t.runs[0]?.finish({ ran: ["a.feature"] });
      await settle();
      t.write("src/a.steps.ts");
      await vi.advanceTimersByTimeAsync(100);
      t.write("src/b.steps.ts");
      await vi.advanceTimersByTimeAsync(100);

      t.supervisor.interrupt();
      t.runs[1]?.finish({ ran: ["a.feature"] });
      await expect(t.supervisor.done).resolves.toMatchObject({ exitCode: 130 });
      expect(t.runs).toHaveLength(2);
    });
  });

  it("returns the last run's result", async () => {
    const t = scripted();
    await settle();
    t.runs[0]?.finish({ ran: ["a.feature"], failed: ["a.feature"], summary: { total: 3, passed: 2, failed: 1 } }, 1);
    await settle();
    t.press("q");

    const outcome = await t.supervisor.done;
    expect(outcome.last?.exitCode).toBe(1);
    expect(outcome.last?.report?.summary).toEqual({ total: 3, passed: 2, failed: 1 });
  });

  it("keeps watching after a run that ended with an error", async () => {
    const t = scripted();
    await settle();
    t.runs[0]?.finish(undefined, 3);
    await settle();

    t.write("src/a.steps.ts");
    await vi.advanceTimersByTimeAsync(100);
    expect(t.runs).toHaveLength(2);
  });

  describe("AM3510: the project folder cannot be watched", () => {
    it("fails before the first run when the watch cannot start", async () => {
      const t = scripted({
        watcher: () => {
          throw Object.assign(new Error("ENOSPC: System limit for number of file watchers reached"), { code: "ENOSPC" });
        },
      });
      await expect(t.supervisor.done).rejects.toBeInstanceOf(WatchError);
      await expect(t.supervisor.done).rejects.toMatchObject({ code: "AM3510", exitCode: 1 });
      await expect(t.supervisor.done).rejects.toThrow(/"\/project".*ENOSPC/su);
      expect(t.runs).toHaveLength(0);
    });

    it("fails when the watch breaks later, after the run that is going has ended", async () => {
      const t = scripted();
      await settle();
      t.fail(Object.assign(new Error("EMFILE: too many open files"), { code: "EMFILE" }));
      const failed = expect(t.supervisor.done).rejects.toMatchObject({ code: "AM3510" });
      t.runs[0]?.finish({ ran: ["a.feature"] });
      await failed;
    });
  });
});
