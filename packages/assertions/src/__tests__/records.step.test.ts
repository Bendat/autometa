import { beforeAll, describe, expect, it, vi } from "vitest";

// The real executor, imported from source on purpose: a record takes the path an attachment takes.
import { createAttachmentScope } from "../../../executor/src/attachments";
import { runInStepScope } from "../../../executor/src/step-scope";
import { registerSecrets } from "../../../env/src/redact";
import { registerTestListener } from "../../../events/src/listener";
import { EnsureError, ensure, extendEnsure } from "../index";
import { recordCheck, unrecorded, withoutValues } from "../internal";
import { tableCompared } from "../record/render";

interface Row {
  version: number;
  matcher: string;
  label?: string;
  mode: string;
  passed: boolean;
  source?: string;
  expected?: string;
  compared?: { actual?: string; truncated?: boolean; columns?: string[]; rows?: number; cells?: string[][] };
  attempts?: number;
  lastFailure?: string;
  folded?: { checked: number; failed: number; total: number; failures?: { index: number; message: string }[] };
  failure?: { message: string; expected?: unknown; actual?: unknown; lossy?: boolean };
  withheld?: boolean;
  masked?: boolean;
  omitted?: { passed: number; failed?: number };
}

const attached: Row[] = [];

beforeAll(() => {
  registerTestListener({
    onAttachment: ({ event }) => {
      if (event.mediaType === "application/vnd.autometa.assertion+json") {
        attached.push(JSON.parse(event.body) as Row);
      }
    },
  });
  registerSecrets({ TILL_PIN: "correct-horse-battery" });
});

/** The records of one step, and what it ended with. */
async function step(run: () => unknown): Promise<{ rows: Row[]; error: unknown }> {
  attached.length = 0;
  const scope = createAttachmentScope({ pickle: { feature: {}, scenario: {} } as never, step: { id: "s" } as never });
  let error: unknown;
  try {
    await runInStepScope(() => scope.run(run));
  } catch (caught) {
    error = caught;
  }
  return { rows: [...attached], error };
}

describe("an assertion in a step", () => {
  it("records a passing check: matcher, label, mode, place and the expected value", async () => {
    const { rows } = await step(() => {
      ensure(201, { label: "status" }).toBe(201);
    });
    expect(rows).toEqual([
      {
        version: 1,
        matcher: "toBe",
        label: "status",
        mode: "hard",
        passed: true,
        source: expect.stringMatching(/records\.step\.test\.ts:\d+$/),
        expected: "201",
        compared: { actual: "201" },
      },
    ]);
  });

  it("never holds the value of a passing check outside `compared`, and only for a matcher that compares values", async () => {
    const { rows } = await step(() => {
      ensure("Flat White").toBeDefined();
      ensure("Flat White").toBeTruthy();
      ensure("Flat White").not.toBe("Mocha");
    });
    expect(rows.map((row) => row.matcher)).toEqual(["toBeDefined", "toBeTruthy", "not.toBe"]);
    expect(JSON.stringify(rows.slice(0, 2))).not.toContain("Flat White");
    expect(rows[2]?.compared).toEqual({ actual: "'Flat White'" });
  });

  it("records a passing table check as its columns and the compared cells", async () => {
    const { rows } = await step(() => {
      ensure([{ drink: "Latte", price: 4 }]).toMatchTable([{ drink: "Latte" }]);
    });
    expect(rows[0]?.compared).toEqual({ columns: ["drink"], rows: 1, cells: [["Latte"]] });
    expect(rows[0]?.expected).toBeUndefined();
    expect(rows[0]?.masked).toBeUndefined();
  });

  it("records only the compared cells of a table, redacted and capped", async () => {
    const { rows } = await step(() => {
      const orders = [{ reportsTo: "correct-horse-battery", note: "not compared", authorization: "Bearer abc", cups: 2 }];
      ensure(orders).toContainTableRows([{ "Reports To": "correct-horse-battery", authorization: "Bearer abc", cups: 2 }]);
      ensure([{ id: 1 }, { other: true }]).toContainTableRows([{ id: 1 }]);
      const many = Array.from({ length: 500 }, (_, id) => ({ id, label: "x".repeat(20) }));
      ensure(many).toContainTableRows([{ id: 1, label: "x".repeat(20) }]);
    });
    expect(rows[0]?.compared).toEqual({
      columns: ["Reports To", "authorization", "cups"],
      rows: 1,
      cells: [[expect.not.stringContaining("correct-horse"), "•••• redacted", "2"]],
    });
    expect(rows[0]?.masked).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("Bearer abc");
    expect(JSON.stringify(rows)).not.toContain("not compared");
    expect(rows[1]?.compared?.cells).toEqual([["1"], ["(missing)"]]);
    expect(rows[2]?.compared?.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(rows[2]?.compared?.cells))).toBeLessThanOrEqual(4096);
    expect(rows[2]?.compared?.actual).toBeUndefined();
  });

  it("masks a cell whose resolved path goes through a credential, however the column is written", async () => {
    const { rows } = await step(() => {
      const replies = [{ headers: { authorization: "Bearer x", "set-cookie": "a=1" }, proxyAuthorization: "Basic y" }];
      ensure(replies).toMatchTable([{ "headers.authorization": "Bearer x" }]);
      ensure(replies).toMatchTable([{ "headers.set-cookie": "a=1" }]);
      ensure([{ authorization: { token: "tok-1" } }]).toMatchTable([{ "authorization.token": "tok-1" }]);
    });
    expect(rows.map((row) => row.compared?.cells)).toEqual([[["•••• redacted"]], [["•••• redacted"]], [["•••• redacted"]]]);
    expect(rows.map((row) => row.masked)).toEqual([true, true, true]);
    expect(JSON.stringify(rows)).not.toMatch(/Bearer x|a=1|tok-1/);
  });

  it("shows the cells that are not text, and says when rows or a long cell were left out", async () => {
    const { rows } = await step(() => {
      ensure([{ price: { amount: 4 }, ready: true }]).toMatchTable([{ price: { amount: 4 }, ready: true }]);
      const many = Array.from({ length: 101 }, () => ({ id: 1 }));
      ensure(many).toContainTableRows([{ id: 1 }]);
      const long = "é".repeat(3000);
      ensure([{ note: long }, { note: long }]).toContainTableRows([{ note: long }]);
      ensure([Object.defineProperty({}, "drink", { get: () => "Latte", enumerable: true })]).toMatchTable([{ drink: "Latte" }]);
    });
    expect(rows[0]?.compared?.cells).toEqual([["{ amount: 4 }", "true"]]);
    expect(rows[1]?.compared).toMatchObject({ rows: 1, truncated: true });
    expect(rows[1]?.compared?.cells).toHaveLength(100);
    expect(rows[2]?.compared).toMatchObject({ truncated: true, cells: [[expect.stringMatching(/…$/)]] });
    expect(rows[3]?.compared?.cells).toEqual([["[Getter]"]]);
  });

  it("marks a record `masked` when a secret or a credential was taken out of any value", async () => {
    const { rows } = await step(() => {
      ensure("correct-horse-battery").toBe("correct-horse-battery");
      ensure({ headers: { cookie: "a=1" } }).toBeDefined();
      ensure({ headers: { cookie: "a=1" }, ok: true }).toMatchObject({ ok: true });
      ensure("Latte", { label: "till correct-horse-battery" }).toBeDefined();
      ensure("Latte").toBe("Latte");
      ensure.soft("Latte").toBe("correct-horse-battery");
      ensure(["correct-horse-battery"]).each((each) => each.toBe("x"));
    });
    expect(rows.map((row) => row.masked)).toEqual([true, undefined, true, true, undefined, true, true]);
  });

  it("names its subject with `as`, which is the `label` option", async () => {
    const { rows, error } = await step(() => {
      ensure(1).as("the repair job").toBe(1);
      ensure(1).not.as("the repair job").toBe(2);
      ensure([1]).as("the repair jobs").map((job) => job).toHaveLength(1);
      ensure.soft(1).as("the repair job").toBe(2).toBe(1);
    });
    expect(rows.map((row) => row.label)).toEqual([
      "the repair job",
      "the repair job",
      "the repair jobs",
      "the repair job",
      "the repair job",
    ]);
    expect((error as Error).message).toContain("the repair job");
  });

  it("names a domain matcher's subject by the matcher's own noun, unless the chain says one", async () => {
    const cafe = extendEnsure({
      matchers: {
        toHaveOutcome(actual: unknown, { label }: { label?: string }, expected: string) {
          if (actual !== expected) {
            throw new EnsureError({ matcher: "toHaveOutcome", message: "no", receivedLabel: label ?? "none" });
          }
        },
      },
      subjects: { toHaveOutcome: "the repair job" },
    }) as unknown as (value: unknown) => { toHaveOutcome(expected: string): void; as(label: string): never };
    const { rows, error } = await step(() => {
      cafe("applied").toHaveOutcome("applied");
      (cafe("applied").as("the second job") as unknown as { toHaveOutcome(e: string): void }).toHaveOutcome("applied");
      cafe("failed").toHaveOutcome("applied");
    });
    expect(rows.map((row) => row.label)).toEqual(["the repair job", "the second job", "the repair job"]);
    expect(error).toMatchObject({ label: "the repair job" });
  });

  it("uses the matcher's noun for a polled check too", async () => {
    const cafe = extendEnsure({ matchers: { toBeDone: () => undefined }, subjects: { toBeDone: "the repair job" } });
    const { rows } = await step(async () => {
      await (cafe.eventually(() => 1, { timeout: 100 }) as unknown as { toBeDone(): Promise<unknown> }).toBeDone();
    });
    expect(rows[0]).toMatchObject({ mode: "polled", label: "the repair job" });
  });

  it("cuts a compared value at 2 KB and says so", async () => {
    const { rows } = await step(() => {
      const note = "é".repeat(3000);
      ensure(note).toBe(note);
    });
    expect(rows[0]?.compared?.truncated).toBe(true);
    expect(Buffer.byteLength(rows[0]?.compared?.actual ?? "")).toBeLessThanOrEqual(2048);
    expect(rows[0]?.compared?.actual).not.toContain("�");
  });

  it("redacts secrets and credential headers, before it cuts", async () => {
    const { rows } = await step(() => {
      const long = `${"x".repeat(2040)}correct-horse-battery`;
      ensure(long).toBe(long);
      ensure({ request: { headers: { Authorization: "Bearer abc" } }, status: 200 }).toMatchObject({ status: 200 });
    });
    expect(JSON.stringify(rows)).not.toContain("correct-");
    expect(JSON.stringify(rows)).not.toContain("Bearer abc");
  });

  it("records a failure with its message and a redacted diff", async () => {
    const { rows, error } = await step(() => {
      ensure({ pin: "correct-horse-battery", total: 9.5 }, { label: "bill" }).toEqual({ pin: "0000", total: 10 });
    });
    expect(error).toBeInstanceOf(EnsureError);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ matcher: "toEqual", passed: false, mode: "hard" });
    expect(rows[0]?.failure?.message).toContain("Expected values to be deeply equal");
    expect(rows[0]?.failure?.expected).toEqual({ pin: "0000", total: 10 });
    expect(JSON.stringify(rows)).not.toContain("correct-horse-battery");
  });

  it("records soft failures in order, then fails the step at its end", async () => {
    const { rows, error } = await step(() => {
      ensure.soft(1).toBe(2);
      ensure.soft(3).toBe(3);
      ensure.soft("a").toBe("b");
    });
    expect((error as Error).name).toBe("EnsureAggregateError");
    expect(rows.map((row) => [row.mode, row.passed])).toEqual([
      ["soft", false],
      ["soft", true],
      ["soft", false],
    ]);
    expect(rows[0]?.source).toMatch(/records\.step\.test\.ts:\d+$/);
  });

  it("records what ensure.all collects as soft", async () => {
    const { rows } = await step(() =>
      ensure.all(() => {
        ensure(1).toBe(2);
        ensure(1).toBe(1);
      })
    );
    expect(rows.map((row) => [row.mode, row.passed])).toEqual([
      ["soft", false],
      ["soft", true],
    ]);
  });

  it("folds each() into one row listing the failures", async () => {
    const { rows } = await step(() => {
      ensure.soft([1, 2, 3, 4], { label: "prices" }).each((price) => price.toBeLessThan(3));
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      matcher: "each",
      label: "prices",
      passed: false,
      folded: { checked: 4, failed: 2, total: 4, failures: [{ index: 2 }, { index: 3 }] },
    });
    expect(rows[0]?.source).toMatch(/records\.step\.test\.ts:\d+$/);
  });

  it("says how far a hard each() got", async () => {
    const { rows } = await step(() => {
      ensure([1, 2, 3]).each((price) => price.toBe(1));
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.folded).toMatchObject({ checked: 2, failed: 1, total: 3 });
  });

  it("records a passing each() and a failing navigation", async () => {
    const { rows } = await step(() => {
      ensure([1, 2]).each((price) => price.toBeGreaterThan(0));
      ensure.soft({ a: 1 }).prop("a").toBe(1);
      ensure.soft(1 as unknown as { a: number }).prop("a");
    });
    expect(rows.map((row) => [row.matcher, row.passed])).toEqual([
      ["each", true],
      ["toBe", true],
      ["prop", false],
    ]);
    expect(rows[0]?.folded).toEqual({ checked: 2, failed: 0, total: 2 });
  });

  it("records one row for a poll, with its attempts and the last failure", async () => {
    let brewed = 0;
    const { rows } = await step(() =>
      ensure.eventually(() => ++brewed, { attempts: 5, interval: 0 }).toBe(3)
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ matcher: "toBe", mode: "polled", passed: true, attempts: 3, expected: "3" });
    expect(rows[0]?.lastFailure).toContain("Expected values to be strictly equal");
    expect(rows[0]?.source).toMatch(/records\.step\.test\.ts:\d+$/);
  });

  it("records a poll that gave up", async () => {
    const { rows } = await step(() => ensure.soft.eventually(() => 1, { attempts: 2, interval: 0 }).toBe(3));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ mode: "polled", passed: false, attempts: 2, failure: { expected: 3, actual: 1 } });
  });

  it("records resolves and rejects once each", async () => {
    const { rows } = await step(async () => {
      await ensure(Promise.resolve(4)).resolves.toBe(4);
      await ensure(Promise.reject(new Error("no beans"))).rejects.toThrow("beans");
      await ensure.soft(Promise.resolve(4)).resolves.toBe(5);
    });
    expect(rows.map((row) => [row.matcher, row.mode, row.passed])).toEqual([
      ["resolves.toBe", "hard", true],
      ["rejects.toThrow", "hard", true],
      ["resolves.toBe", "soft", false],
    ]);
    expect(rows[0]?.compared).toEqual({ actual: "4" });
    expect(rows[2]?.source).toMatch(/records\.step\.test\.ts:\d+$/);
  });

  it("records a custom matcher like a built-in, without its subject, and not what it asserts itself", async () => {
    const till = extendEnsure({
      matchers: {
        toBeHot(cup: { temperature: number }) {
          ensure(cup.temperature).toBeGreaterThan(60);
        },
      },
    });
    const { rows } = await step(() => {
      (till({ temperature: 70 }) as unknown as { toBeHot(): void }).toBeHot();
      (till({ temperature: 20 }) as unknown as { toBeHot(): void }).toBeHot();
    });
    expect(rows.map((row) => [row.matcher, row.passed])).toEqual([
      ["toBeHot", true],
      ["toBeHot", false],
    ]);
    expect(rows[0]?.compared).toBeUndefined();
  });

  it("does not record the checks a matcher runs on each element", async () => {
    const { rows } = await step(() => {
      ensure([1, 5]).toSatisfyAny((price) => price.toBeGreaterThan(4));
    });
    expect(rows.map((row) => row.matcher)).toEqual(["toSatisfyAny"]);
  });

  it("lists 200 rows a step, then counts the rest", async () => {
    const { rows } = await step(() => {
      for (let cup = 0; cup < 250; cup += 1) {
        ensure(cup).toBe(cup);
      }
      ensure.soft(1).toBe(2);
    });
    expect(rows).toHaveLength(202);
    expect(rows[200]).toMatchObject({ matcher: "toBe", passed: false });
    expect(rows[201]).toMatchObject({ matcher: "omitted", passed: true, omitted: { passed: 50 } });
  });

  it("keeps values out of a record when asked, and records nothing when asked", async () => {
    const { rows } = await step(() => {
      withoutValues(() => {
        ensure.soft("hidden-by-name").toBe("hidden-by-name");
        ensure.soft("hidden-by-name").toBe("other");
      });
      unrecorded(() => ensure(1).toBe(1));
    });
    expect(rows.map((row) => [row.passed, row.withheld])).toEqual([
      [true, true],
      [false, true],
    ]);
    expect(JSON.stringify(rows)).not.toContain("hidden-by-name");
    expect(rows[0]?.source).toBeUndefined();
  });

  it("records nothing outside a step", () => {
    attached.length = 0;
    ensure(1).toBe(1);
    expect(attached).toEqual([]);
  });
});

describe("a failure's stack", () => {
  it("still reaches the caller's line, however many frames recording adds", () => {
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 5;
    let stack = "";
    try {
      ensure(1).toBe(2);
    } catch (error) {
      stack = (error as Error).stack ?? "";
    } finally {
      Error.stackTraceLimit = limit;
    }
    expect(stack).toContain("records.step.test");
  });
});

describe("a passed poll", () => {
  it("keeps the last failure's sentence and none of the values an earlier attempt saw", async () => {
    let asked = 0;
    const { rows } = await step(() =>
      ensure.eventually(() => (++asked === 1 ? { password: "swordfish", state: "brewing" } : { state: "ready" }), { attempts: 3, interval: 0 }).toMatchObject({ state: "ready" })
    );
    expect(rows[0]).toMatchObject({ passed: true, attempts: 2 });
    expect(rows[0]?.lastFailure).toContain("toMatchObject");
    expect(JSON.stringify(rows)).not.toContain("swordfish");
    expect(JSON.stringify(rows)).not.toContain("brewing");
  });

  it("does not repeat the words of a producer that threw, or of a matcher that could say anything", async () => {
    let asked = 0;
    const { rows } = await step(() =>
      ensure.eventually(() => {
        if (++asked === 1) {
          throw new TypeError("bad token swordfish");
        }
        return 1;
      }, { attempts: 3, interval: 0 }).toBe(1)
    );
    expect(rows[0]?.lastFailure).toBe("the producer threw TypeError");
    expect(JSON.stringify(rows)).not.toContain("swordfish");
  });
});

describe("the top of a failure's stack", () => {
  const top = (error: unknown): string =>
    ((error as Error).stack ?? "").split("\n").find((line) => line.trimStart().startsWith("at ")) ?? "";

  it("is the caller's line, hard, soft, or inside each()", async () => {
    const hard = await step(() => {
      ensure(1).toBe(2);
    });
    expect(top(hard.error)).toContain("records.step.test");
    const soft = await step(() => {
      ensure.soft(1).toBe(2);
    });
    expect(top((soft.error as { failures?: unknown[] } | undefined)?.failures?.[0] ?? soft.error ?? {})).not.toContain("record/assertion");
    const each = await step(() => {
      ensure([1]).each((item) => item.toBe(2));
    });
    expect(top(each.error)).toContain("records.step.test");
  });
});

describe("the frames of a failed matcher", () => {
  const stackUnder = async (setting: string | undefined): Promise<string> => {
    const before = process.env["AUTOMETA_STACK"];
    if (setting === undefined) {
      delete process.env["AUTOMETA_STACK"];
    } else {
      process.env["AUTOMETA_STACK"] = setting;
    }
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 10;
    try {
      const { error } = await step(() => {
        ensure(1).toBe(2);
      });
      return (error as Error).stack ?? "";
    } finally {
      Error.stackTraceLimit = limit;
      if (before === undefined) {
        delete process.env["AUTOMETA_STACK"];
      } else {
        process.env["AUTOMETA_STACK"] = before;
      }
    }
  };

  it("are cut by default", async () => {
    const stack = await stackUnder(undefined);
    expect(stack).not.toContain("assertToBe");
    expect(stack).toContain("records.step.test");
  });

  it("are all kept under AUTOMETA_STACK=full", async () => {
    const stack = await stackUnder("full");
    expect(stack).toContain("assertToBe");
    expect(stack).toContain("records.step.test");
  });
});

describe("rendering a recorded value", () => {
  /** An object whose getter counts how often it is read, in an object, an array and a map. */
  function counting() {
    let reads = 0;
    const lazy = {
      get next() {
        return ++reads;
      },
      set ignored(_value: number) {
        // nothing to keep
      },
    };
    const list = [0];
    Object.defineProperty(list, 0, { enumerable: true, get: () => ++reads });
    return { lazy, list, reads: () => reads };
  }

  it("never calls a getter, and says there is one", async () => {
    const { lazy, list, reads } = counting();
    const subjects = [lazy, list, new Map([["held", lazy]]), new Set([lazy])];
    const passed = await step(() => {
      for (const subject of subjects) {
        ensure(subject).toBe(subject);
      }
    });
    expect(reads()).toBe(0);
    // A failing matcher reads the getter itself, to print what it received. Recording the failure adds no read to those.
    expect(() => unrecorded(() => ensure(lazy).toBe(1))).toThrow();
    const printing = reads();
    const failed = await step(() => {
      ensure(lazy).toBe(1);
    });
    expect(reads() - printing).toBe(printing);
    expect(passed.rows[0]?.compared?.actual).toContain("next: [Getter]");
    expect(passed.rows[0]?.compared?.actual).toContain("ignored: [Setter]");
    expect(passed.rows[1]?.compared?.actual).toContain("[Getter]");
    expect(JSON.stringify(failed.rows[0]?.failure?.actual)).toContain("[Getter]");
  });

  it("keeps an own __proto__ key, so two payloads that differ only there still show apart", async () => {
    const admin = JSON.parse('{"__proto__":{"admin":true}}') as unknown;
    const guest = JSON.parse('{"__proto__":{"admin":false}}') as unknown;
    const failed = await step(() => {
      ensure(admin).toEqual(guest);
    });
    const failure = failed.rows[0]?.failure;
    expect(JSON.stringify(failure?.actual)).toContain('"__proto__":{"admin":true}');
    expect(JSON.stringify(failure?.expected)).toContain('"__proto__":{"admin":false}');
    const passed = await step(() => {
      ensure(admin).toBe(admin);
    });
    expect(passed.rows[0]?.compared?.actual).toContain("__proto__");
  });

  it("reads no member past the hundred it shows", async () => {
    const asked = new Map<string | symbol, number>();
    const wide: Record<string, unknown> = {};
    for (let index = 0; index < 101; index += 1) {
      wide[`k${index}`] = index;
    }
    const last = new Proxy(wide, {
      getOwnPropertyDescriptor(target, key) {
        asked.set(key, (asked.get(key) ?? 0) + 1);
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    const { rows } = await step(() => {
      ensure(last).toBe(last);
    });
    expect(rows[0]?.compared?.actual).toBeDefined();
    // Listing the keys asks each whether it is listed. A shown one is asked once more for its value; the one past the
    // hundred is not, so it is asked half as often.
    expect(asked.get("k100")).toBe((asked.get("k0") as number) / 2);
  });
});

describe("what a passing record compares", () => {
  const orders = [{ id: "ord_1", note: "a long document" }];

  it("is the length for toHaveLength, not the whole value", async () => {
    const { rows } = await step(async () => {
      ensure(orders).toHaveLength(1);
      ensure(orders).not.toHaveLength(2);
      ensure("Latte").toHaveLength({ min: 1 });
      ensure(7).not.toHaveLength(1);
      await ensure(Promise.resolve(orders)).resolves.toHaveLength(1);
    });
    expect(rows.map((row) => row.compared)).toEqual([{ actual: "1" }, { actual: "1" }, { actual: "5" }, undefined, { actual: "1" }]);
    expect(JSON.stringify(rows)).not.toContain("a long document");
  });

  it("runs no `length` getter of a typed array's own to record it", async () => {
    let reads = 0;
    class Counted extends Uint8Array {
      override get length(): number {
        reads += 1;
        return 2;
      }
    }
    const cups = new Counted(2);
    // What the matcher itself reads, with nothing recorded: the record may add no read to it.
    reads = 0;
    unrecorded(() => ensure(cups).toHaveLength(2));
    const matched = reads;
    reads = 0;
    const { rows } = await step(() => {
      ensure(cups).toHaveLength(2);
    });
    expect(rows).toMatchObject([{ matcher: "toHaveLength", passed: true }]);
    expect(rows[0]?.compared).toBeUndefined();
    expect(reads).toBe(matched);
  });

  it("is the length of a typed array and a Buffer, by the language's own accessor", async () => {
    const { rows } = await step(() => {
      ensure(new Uint16Array(3)).toHaveLength(3);
      ensure(Buffer.from("tea")).toHaveLength(3);
    });
    expect(rows.map((row) => row.compared)).toEqual([{ actual: "3" }, { actual: "3" }]);
  });

  it("is the property for toHaveProperty, and nothing when there is none", async () => {
    const order = { customer: { name: "Ada" }, note: "a long document", lines: [{ cups: 2 }] };
    const { rows } = await step(() => {
      ensure(order).toHaveProperty("customer.name");
      ensure(order).toHaveProperty(["lines", 0, "cups"], 2);
      ensure(order).toHaveProperty("lines[0].cups");
      ensure(order).not.toHaveProperty("customer.name", "Grace");
      ensure(order).not.toHaveProperty("missing.path");
    });
    expect(rows.map((row) => row.compared)).toEqual([{ actual: "'Ada'" }, { actual: "2" }, { actual: "2" }, { actual: "'Ada'" }, undefined]);
    expect(JSON.stringify(rows)).not.toContain("a long document");
  });

  it("masks a property that a credential's name leads to, and a declared secret", async () => {
    const reply = { headers: { Authorization: "Bearer abc" }, till: { pin: "correct-horse-battery" } };
    const { rows } = await step(() => {
      ensure(reply).toHaveProperty("headers.Authorization");
      ensure(reply.headers).toHaveProperty("Authorization");
      ensure(reply).toHaveProperty("till.pin");
    });
    expect(rows.map((row) => row.masked)).toEqual([true, true, true]);
    expect(JSON.stringify(rows)).not.toContain("Bearer abc");
    expect(JSON.stringify(rows)).not.toContain("correct-horse");
  });

  it("calls no getter to read the property again", async () => {
    let reads = 0;
    const cup = {
      get size() {
        reads += 1;
        return "large";
      },
    };
    const { rows } = await step(() => {
      ensure(cup).toHaveProperty("size");
    });
    expect(rows[0]?.compared).toEqual({ actual: "[Getter]" });
    expect(reads).toBe(1);
  });
});

describe("a poll whose values are withheld", () => {
  it("says only which matcher did not pass, not what it was asked for", async () => {
    let asked = 0;
    const { rows } = await step(() =>
      withoutValues(() =>
        ensure
          .eventually((): object => (++asked === 1 ? {} : { "bob-secret-token": 1 }), { attempts: 3, interval: 0 })
          .toHaveProperty("bob-secret-token")
      )
    );
    expect(rows[0]).toMatchObject({ passed: true, attempts: 2, withheld: true, lastFailure: "toHaveProperty did not pass" });
    expect(JSON.stringify(rows)).not.toContain("bob-secret-token");
  });
});

describe("a poll that gave up on a comparison", () => {
  const poll = () => ensure.eventually(() => ({ n: 1 }), { attempts: 1 }).toEqual({ n: 2 });

  it("records the same diff as the assertion made once, with its attempts", async () => {
    const once = await step(() => ensure({ n: 1 }).toEqual({ n: 2 }));
    const polled = await step(poll);
    const failure = polled.rows[0]?.failure;
    expect(once.rows[0]?.failure).toMatchObject({ expected: { n: 2 }, actual: { n: 1 } });
    expect(failure?.expected).toEqual(once.rows[0]?.failure?.expected);
    expect(failure?.actual).toEqual(once.rows[0]?.failure?.actual);
    expect(failure?.message).toContain("did not pass after 1 attempt");
    expect(polled.rows[0]?.attempts).toBe(1);
  });

  it("still records no value where values are withheld", async () => {
    const { rows } = await step(() => withoutValues(poll));
    expect(rows[0]).toMatchObject({ passed: false, attempts: 1, withheld: true });
    expect(Object.keys(rows[0]?.failure ?? {})).toEqual(["message"]);
    expect(JSON.stringify(rows)).not.toMatch(/"n"|n: \d/);
  });
});

describe("a check made outside `ensure` (`recordCheck`)", () => {
  const check = { matcher: "body", label: "body of the order", mode: "hard" as const };

  it("records what passed: the expected text, with its prefix, and what was received", async () => {
    const { rows } = await step(() => {
      recordCheck({ ...check, passed: true, expectedPrefix: "at least ", values: () => ({ expected: { cups: 1 }, actual: { cups: 1 } }) });
      recordCheck({ ...check, matcher: "status", passed: true, expected: "201" });
      recordCheck({ ...check, passed: true, values: () => ({ actual: "‹masked›", masked: true }) });
    });
    expect(rows.map((row) => [row.expected, row.compared?.actual, row.masked])).toEqual([
      ["at least { cups: 1 }", "{ cups: 1 }", undefined],
      ["201", undefined, undefined],
      [undefined, "'‹masked›'", true],
    ]);
  });

  it("records what failed with its message and diff sides", async () => {
    const { rows } = await step(() => {
      recordCheck({ ...check, passed: false, message: "no", values: () => ({ expected: "latte", actual: undefined }) });
      recordCheck({ ...check, passed: false, expected: "200", message: "no", values: () => ({ actual: 201 }) });
      recordCheck({ ...check, passed: false, withheld: true });
    });
    expect(rows[0]?.failure).toEqual({ message: "no", expected: "latte", actual: "undefined" });
    expect(rows[1]?.failure).toEqual({ message: "no", expected: "200", actual: 201 });
    expect(rows[2]).toMatchObject({ passed: false, withheld: true, failure: { message: "" } });
  });

  it("holds no value when its values cannot be read, and marks a declared secret", async () => {
    const { rows } = await step(() => {
      recordCheck({
        ...check,
        passed: true,
        values: () => {
          throw new Error("unreadable");
        },
      });
      recordCheck({ ...check, passed: true, values: () => ({ actual: "correct-horse-battery" }) });
    });
    expect(rows[0]).toMatchObject({ withheld: true, passed: true });
    expect(rows[0]?.compared).toBeUndefined();
    expect(rows[1]?.masked).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("correct-horse");
  });

  it("writes nothing outside a run, or where recording is off", async () => {
    attached.length = 0;
    recordCheck({ ...check, passed: true });
    recordCheck({ ...check, passed: false });
    const { rows } = await step(() => {
      unrecorded(() => recordCheck({ ...check, passed: true }));
    });
    expect(rows).toEqual([]);
  });
});

describe("the compared table", () => {
  it("is read from a step's table, rows of objects or `hashes()`", () => {
    const subject = [{ drink: "Latte" }];
    const expected = { columns: ["drink"], rows: 1, cells: [["Latte"]] };
    expect(tableCompared({ raw: () => [["drink"], ["Latte"]] }, subject)).toEqual(expected);
    expect(tableCompared({ hashes: () => [{ drink: "Latte" }] }, subject)).toEqual(expected);
    expect(tableCompared([{ drink: "Latte" }], subject)).toEqual(expected);
    expect(tableCompared({ raw: () => [] }, [])).toEqual({ columns: [], rows: 0, cells: [] });
  });

  it("has no cells for a subject that is no list, and is left out when the table cannot be read", () => {
    expect(tableCompared([{ drink: "Latte" }], "Latte")).toEqual({ columns: ["drink"], rows: 1 });
    expect(tableCompared(undefined, [])).toBeUndefined();
  });
});

describe("a failure whose recorded values were cut", () => {
  const long = (last: number): number[] => [...Array.from({ length: 100 }, (_, index) => index), last];
  const deep = (leaf: string): unknown => ({ a: { b: { c: { d: { e: { f: { g: leaf } } } } } } });
  const wide = (last: number): Record<string, number> =>
    Object.fromEntries(Array.from({ length: 101 }, (_, index) => [`key${index}`, index === 100 ? last : index]));
  const many = (last: string): string[] => [...Array.from({ length: 20 }, () => "x".repeat(1000)), last];
  const unreadable = new Proxy(
    {},
    {
      ownKeys: () => {
        throw new Error("no keys");
      },
    }
  );

  it.each([
    ["more members than are recorded", long(1), long(2)],
    ["more keys than are recorded", wide(1), wide(2)],
    ["a larger Set than is recorded", new Set(long(101)), new Set(long(102))],
    ["a larger Map than is recorded", new Map(Object.entries(wide(1))), new Map(Object.entries(wide(2)))],
    ["more depth than is recorded", deep("one"), deep("two")],
    ["more bytes than are recorded", many("one"), many("two")],
  ])("is marked lossy: %s", async (_, actual, expected) => {
    const { rows } = await step(() => {
      ensure(actual).toEqual(expected);
    });

    expect(rows[0]?.failure?.lossy).toBe(true);
  });

  it("is marked lossy when a side cannot be read", async () => {
    const { rows } = await step(() => {
      recordCheck({
        matcher: "body",
        label: "body",
        mode: "hard",
        passed: false,
        message: "the body differs",
        values: () => ({ expected: {}, actual: unreadable }),
      });
    });

    expect(rows[0]?.failure).toMatchObject({ actual: "[unreadable]", lossy: true });
  });

  it("is not marked when both sides are recorded whole", async () => {
    const { rows } = await step(() => {
      ensure({ total: 1, lines: [1, 2] }).toEqual({ total: 2, lines: [1, 2] });
    });

    expect(rows[0]?.failure).not.toHaveProperty("lossy");
  });
});

describe("where a row says it was made", () => {
  const linesOf = (rows: readonly Row[]): number[] => rows.map((row) => Number(row.source?.split(":").at(-1)));

  it("is the caller's line for each way a row is written", async () => {
    const till = extendEnsure({
      matchers: {
        toBeHot(cup: number) {
          if (cup < 60) {
            throw new EnsureError({ matcher: "toBeHot", message: "cold" });
          }
        },
        toBeBrewed: () => Promise.resolve(),
      },
      track: () => undefined,
    }) as unknown as (value: unknown) => { toBeHot(): void; toBeBrewed(): unknown };
    let first = 0;
    const { rows } = await step(async () => {
      first = Number(new Error().stack?.split("\n")[1]?.split(":").at(-2));
      ensure(1).toBe(1);
      ensure.soft(1).toBe(2);
      till(70).toBeHot();
      till(20).toBeBrewed();
      ensure([1]).each((price) => price.toBe(1));
      try {
        ensure(1 as unknown as { a: number }).prop("a");
      } catch {
        // listed, and its line is read
      }
    });
    expect(linesOf(rows).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 7].map((line) => first + line));
  });

  /** How many stacks are captured while `run` runs: what reading a call site costs. */
  async function captured(run: () => unknown): Promise<number> {
    const capture = vi.spyOn(Error, "captureStackTrace");
    try {
      await step(run);
      return capture.mock.calls.length;
    } finally {
      capture.mockRestore();
    }
  }

  it("is not read for a navigation that passes", async () => {
    expect(
      await captured(() => {
        for (let cup = 0; cup < 10; cup += 1) {
          ensure({ a: 1 }).prop("a");
          ensure([{ a: 1 }]).pluck("a");
          ensure([1]).map((price) => price);
        }
      })
    ).toBe(0);
  });

  it("is not read for the elements of each(), only for its row", async () => {
    const run = (items: number[]) => () => ensure(items).each((price) => price.toBeGreaterThan(0));
    await captured(run([1]));
    const one = await captured(run([1]));
    const five = await captured(run([1, 2, 3, 4, 5]));
    expect(five).toBe(one);
  });

  it("is not read for a pass past the step's row limit", async () => {
    const at = async (times: number): Promise<number> =>
      captured(() => {
        for (let cup = 0; cup < times; cup += 1) {
          ensure(cup).toBe(cup);
        }
      });
    // The first run of a line captures twice: once for its place, once to resolve it.
    await at(1);
    expect(await at(300)).toBe(await at(200));
  });

  it("is not read for an error that is no verdict", async () => {
    const till = extendEnsure({
      matchers: {
        toBeBroken() {
          throw new TypeError("broken matcher");
        },
      },
    }) as unknown as (value: unknown) => { toBeBroken(): void };
    expect(await captured(() => till(1).toBeBroken())).toBe(0);
  });
});

describe("a built-in check after an asynchronous matcher", () => {
  const checked = () =>
    extendEnsure({
      matchers: { passesLater: () => new Promise<void>((resolve) => setTimeout(resolve, 1)) },
      track: () => undefined,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any;

  it("gives the chain, not a promise, and is recorded when it runs", async () => {
    for (const soft of [false, true]) {
      const { rows, error } = await step(async () => {
        const ensureAny = checked();
        const chain = (soft ? ensureAny.soft : ensureAny)(1).passesLater().toBe(1);
        // A soft chain hides its value.
        expect(chain.value).toBe(soft ? undefined : 1);
        chain.toBe(1).not.toBe(2);
        await chain;
      });
      expect(error).toBeUndefined();
      expect(rows.map((row) => row.matcher)).toEqual(["toBe", "toBe", "not.toBe", "passesLater"]);
    }
  });
});

describe("what a custom matcher says about its call", () => {
  it("is in its record, whether said at once or while the verdict is still to come", async () => {
    const own = extendEnsure({
      matchers: {
        async toBeSeen(_subject: unknown, { annotate }) {
          annotate?.({ label: "order › status", args: ["Ready"], delegate: "playwright" });
          await Promise.resolve();
          annotate?.({ name: "toContainText", mode: "polled", attempts: 3 });
        },
      },
      track: () => undefined,
    });
    const { rows } = await step(async () => {
      await (own("subject") as unknown as { toBeSeen(): PromiseLike<void> }).toBeSeen();
    });
    expect(rows).toMatchObject([
      {
        matcher: "toContainText",
        label: "order › status",
        mode: "polled",
        attempts: 3,
        delegate: "playwright",
        expected: "'Ready'",
        passed: true,
      },
    ]);
  });
});
