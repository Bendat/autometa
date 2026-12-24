// A step lists what it asserted, in order, behind a quiet count; a failed step shows its rows open (AC7).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ASSERTION_MEDIA_TYPE } from "@autometa/messages";
import type { Envelope } from "@cucumber/messages";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fixtureEnvelopes, fixtureRun, scenarioNamed } from "./__tests__/helpers.js";
import { manualScheduler, openReport, type ReportDocument } from "./__tests__/open.js";
import { logLabel } from "./app/format.js";
// The real producer, from source, as `@autometa/assertions`' own record specs take it.
import { ensure } from "../../assertions/src/index.js";
import { registerTestListener } from "../../events/src/listener.js";
import { createAttachmentScope } from "../../executor/src/attachments.js";
import { runInStepScope } from "../../executor/src/step-scope.js";
import { countOf, phraseOf, sentenceOf, type AssertionRow } from "./app/assertions.js";

const RUN = "all-features";
const NAME = "Order a drink that is out of stock";
const SCENARIO = scenarioNamed(fixtureRun(`${RUN}.ndjson`), NAME);

/** A step of the scenario itself: the Background's steps and the hooks are folded away until opened. */
const PASSED = SCENARIO.steps.findIndex((step) => !step.isBackground && step.status === "passed") + 1;

const row = (extra: Partial<AssertionRow>): AssertionRow => ({ matcher: "toBe", mode: "hard", passed: true, ...extra });

const FAILED = SCENARIO.steps.findIndex((step) => step.status === "failed") + 1;

/** The message `toMatchObject` fails with: the sentence, both values on a line each, then jest's text diff. */
const MATCH_MESSAGE = [
  "ensure(received).toMatchObject(expected)",
  "Object does not match the provided subset",
  "",
  'Expected: {"total": {"amount": "10.00", "currency": "GBP"}}',
  'Received: {"total": {"amount": "9.50", "currency": "GBP"}}',
  "",
  "\u001b[32m- Expected  - 1\u001b[39m",
  "\u001b[31m+ Received  + 1\u001b[39m",
  "",
  "  Object {",
  '    "total": Object {',
  '-     "amount": "10.00",',
  '+     "amount": "9.50",',
  '      "currency": "GBP",',
  "    },",
  "  }",
].join("\n");

const mismatch = (extra: Partial<AssertionRow> = {}): AssertionRow =>
  row({
    matcher: "toMatchObject",
    passed: false,
    failure: {
      message: MATCH_MESSAGE,
      expected: { total: { amount: "10.00", currency: "GBP" } },
      actual: { total: { currency: "GBP", amount: "9.50" } },
    },
    ...extra,
  });

/**
 * The stream without the records the fixture already attaches to the failed step, and with `message` (and a stack that
 * repeats it) as what the step failed with.
 */
function failingWith(envelopes: Envelope[], message: string, keep: (body: string) => boolean): Envelope[] {
  return envelopes.flatMap((envelope) => {
    const attachment = envelope.attachment;
    if (attachment?.mediaType === ASSERTION_MEDIA_TYPE && !keep(attachment.body)) {
      return [];
    }
    const finished = envelope.testStepFinished;
    if (finished?.testStepResult.status === "FAILED") {
      return [
        {
          testStepFinished: {
            ...finished,
            testStepResult: {
              ...finished.testStepResult,
              message,
              exception: { type: "EnsureError", message, stackTrace: `EnsureError: ${message}\n    at step (steps.ts:1:1)` },
            },
          },
        } as unknown as Envelope,
      ];
    }
    return [envelope];
  });
}

const ours = (body: string): boolean => !body.includes("4.10");

const logLine = (envelope: Envelope): Envelope =>
  ({
    attachment: {
      ...envelope.attachment,
      mediaType: "text/plain",
      fileName: "till.log",
      body: "drawer opened",
    },
  }) as unknown as Envelope;

/** The fixture with `records` attached to the step or hook at `position` of the scenario's test case. */
function withRecords(places: readonly { position: number; records: readonly AssertionRow[] }[]): Envelope[] {
  const envelopes = fixtureEnvelopes(`${RUN}.ndjson`);
  const pickle = envelopes.find((e) => e.pickle?.name === NAME)?.pickle;
  const testCase = envelopes.find((e) => e.testCase?.pickleId === pickle?.id)?.testCase;
  const started = envelopes.find((e) => e.testCaseStarted?.testCaseId === testCase?.id)?.testCaseStarted;
  return envelopes.flatMap((envelope) => {
    const stepId = envelope.testStepStarted?.testCaseStartedId === started?.id ? envelope.testStepStarted?.testStepId : undefined;
    const found = places.find(({ position }) => stepId !== undefined && testCase?.testSteps[position]?.id === stepId);
    return [
      envelope,
      ...(found?.records ?? []).map((record) => ({
        attachment: {
          testCaseStartedId: started?.id,
          testStepId: stepId,
          mediaType: ASSERTION_MEDIA_TYPE,
          contentEncoding: "IDENTITY",
          body: JSON.stringify({ version: 1, ...record }),
        },
      }) as unknown as Envelope),
    ];
  });
}

describe("the sentence of an assertion", () => {
  it.each([
    [row({ label: "status", expected: "201" }), "status is 201"],
    [row({ matcher: "not.toEqual", expected: "1" }), "value does not equal 1"],
    [row({ matcher: "toBeGreaterThan", label: "total", expected: "4" }), "total is greater than 4"],
    [row({ matcher: "toHaveStatus", expected: "200" }), "value has status 200"],
    [row({ matcher: "not.toMatch", expected: "/a/" }), "value does not match /a/"],
    [row({ label: "total", expected: "'10.00'", passed: false, failure: { message: "m", actual: "9.5" } }), "total is '10.00' (got '9.5')"],
    [row({ matcher: "toMatchTable", label: "lines", compared: { rows: 2, columns: ["drink", "price"] } }), "lines matches the table (2 rows: drink, price)"],
    [row({ matcher: "each", folded: { checked: 50, failed: 2, total: 50 } }), "each element: 48 of 50 passed"],
    [row({ matcher: "each", label: "prices", folded: { checked: 2, failed: 1, total: 5 } }), "prices: 1 of 2 passed, stopped before the other 3"],
    [row({ matcher: "omitted", omitted: { passed: 50 } }), "and 50 more passed"],
    [row({ matcher: "status", label: "the order's status", expected: "201" }), "the order's status is 201"],
    [row({ matcher: "not.header", label: "etag", expected: "'a'" }), "etag is not 'a'"],
    [row({ matcher: "check", label: "etag", expected: "'a'" }), "etag 'a'"],
  ])("%o reads %s", (record, sentence) => {
    expect(sentenceOf(record)).toBe(sentence);
  });

  it("words a matcher it does not know as it is written, and counts what was left out", () => {
    expect(phraseOf("resolves.toBe")).toBe("resolves, and is");
    expect(phraseOf("conforms")).toBe("conforms");
    expect(countOf([row({}), row({ matcher: "omitted", omitted: { passed: 50 } })])).toBe(51);
  });
});

describe("the name of an attachment's type", () => {
  it.each([
    ["text/x.cucumber.log+plain", "Log"],
    ["text/x.cucumber.log+plain;level=error", "Log"],
    ["text/x.cucumber.log+plain;source=console", "Console"],
    ["text/x.cucumber.log+plain; level=warn; source=console", "Console"],
    ["text/plain; charset=utf-8", "Text"],
    ["application/json", "JSON"],
    ["application/problem+json", "JSON"],
    ["image/png", "PNG image"],
    ["text/html", "HTML"],
    ["text/csv", "CSV"],
    ["application/vnd.autometa.http-exchange+json", "HTTP exchange"],
    ["application/vnd.autometa.activity+json", "Activity"],
    ["application/zip", "ZIP file"],
  ])("%s is %s", (mediaType, label) => {
    expect(logLabel(mediaType)).toBe(label);
  });
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "report-assertions-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("a scenario's steps", () => {
  let scheduler: ReturnType<typeof manualScheduler>;
  const open = async (envelopes: Envelope[]): Promise<ReportDocument> => {
    scheduler = manualScheduler();
    return openReport(dir, RUN, `#/s/${SCENARIO.key}`, envelopes, {}, scheduler);
  };
  const counts = (document: ReportDocument): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(".as-count")];
  const texts = (document: ReportDocument): (string | null)[] =>
    [...document.querySelectorAll(".as-text")].map((each) => each.textContent);

  it("counts a passed step's assertions, and lists them when opened", async () => {
    const document = await open(
      withRecords([{ position: PASSED, records: [row({ label: "status", expected: "201" }), row({ label: "total", expected: "4" })] }])
    );
    const count = counts(document).find((each) => each.textContent?.trim() === "2 assertions");
    expect(count?.getAttribute("aria-expanded")).toBe("false");
    expect(texts(document)).not.toContain("status is 201");

    count?.click();
    await scheduler.flush();

    expect(texts(document).slice(0, 2)).toEqual(["status is 201", "total is 4"]);
  });

  it("lists a failed step's soft failures open and in order", async () => {
    const position = SCENARIO.steps.findIndex((step) => step.status === "failed") + 1;
    const failed = (label: string): AssertionRow =>
      row({ label, mode: "soft", passed: false, expected: "1", failure: { message: `${label} differs`, expected: 1, actual: 2 } });
    const document = await open(withRecords([{ position, records: [failed("first"), row({ label: "second" }), failed("third")] }]));

    expect(counts(document)[0]?.getAttribute("aria-expanded")).toBe("true");
    // The fixture's own record of the step's failure comes last.
    expect(texts(document)).toEqual(["first is 1 (got 2)", "second is", "third is 1 (got 2)", "the total is 4.10 (got '0.00')"]);
    expect([...document.querySelectorAll(".as")].map((each) => each.getAttribute("class"))).toEqual(["as no", "as ok", "as no", "as no"]);
    expect(document.querySelector(".as-note")?.textContent).toBe("soft");
  });

  it("opens the rows directly under the count, before logs and attachments", async () => {
    const envelopes = withRecords([{ position: PASSED, records: [row({ label: "first" }), row({ label: "second" })] }]);
    const at = envelopes.findIndex((e) => e.attachment?.body.includes('"first"'));
    envelopes.splice(at, 0, logLine(envelopes[at] as Envelope));
    const document = await open(envelopes);
    const count = counts(document).find((each) => each.textContent?.trim() === "2 assertions");

    count?.click();
    await scheduler.flush();

    const list = count?.nextElementSibling;
    expect(list?.getAttribute("class")).toBe("asserts");
    expect(list?.querySelectorAll(".as")).toHaveLength(2);
    expect(list?.nextElementSibling?.textContent).toContain("till.log");
  });

  const shownDiffs = (document: ReportDocument): Element[] => [...document.querySelectorAll('[aria-label="Expected versus actual"]')];
  const errorText = (document: ReportDocument): string => document.querySelector(".step pre.err")?.textContent ?? "";

  it("shows a failed comparison's diff once: the record's, with keys in one order", async () => {
    const document = await open(failingWith(withRecords([{ position: FAILED, records: [mismatch()] }]), MATCH_MESSAGE, ours));

    expect(shownDiffs(document)).toHaveLength(1);
    // The step already says the message: the row does not say it again.
    expect(document.querySelector(".as-failure")).toBeNull();
    expect(document.querySelector(".as-more[open] [aria-label='Expected versus actual']")).not.toBeNull();
    expect(errorText(document)).toContain("ensure(received).toMatchObject(expected)");
    expect(errorText(document)).toContain("Object does not match the provided subset");
    // Both values are in the diff, so the error does not print them on a line each above it.
    const step = document.querySelector(".step.broke")?.textContent ?? "";
    expect(step).not.toContain("Expected:");
    expect(step).not.toContain("Received:");
    expect(step.match(/Expected/gu)).toHaveLength(1);
    for (const block of document.querySelectorAll(".step.broke pre.err, .as-failure")) {
      expect(block.textContent).not.toContain("- Expected");
      expect(block.textContent).not.toContain("Object {");
    }
    const changed = [...document.querySelectorAll(".diff .a, .diff .d")].map((line) => line.textContent?.trim());
    expect(changed).toEqual([expect.stringContaining('"amount": "10.00"'), expect.stringContaining('"amount": "9.50"')]);
  });

  it("shows one diff for each soft failure, and none of the error's text diffs", async () => {
    const indented = MATCH_MESSAGE.split("\n")
      .map((line) => (line ? `   ${line}` : line))
      .join("\n");
    const message = `2 assertions failed\n\n1) toMatchObject\n${indented}\n\n2) toMatchObject\n${indented}`;
    const soft = (label: string): AssertionRow => mismatch({ label, mode: "soft" });
    const document = await open(failingWith(withRecords([{ position: FAILED, records: [soft("first"), soft("second")] }]), message, ours));

    expect(shownDiffs(document)).toHaveLength(2);
    expect(document.querySelector(".as-failure")).toBeNull();
    expect(errorText(document)).toContain("2) toMatchObject");
    expect(errorText(document)).not.toContain("- Expected");
    expect(errorText(document)).not.toContain("Expected:");
    expect(errorText(document)).not.toContain("Received:");
  });

  it("drops a value printed over several lines whole, and keeps what follows it", async () => {
    const message = [
      "the orders differ",
      "",
      "Expected: {",
      "  total: '10.00'",
      "}",
      'Received: "first line',
      "",
      'last line"',
      "",
      "Received length: 2",
      "Matcher: toEqual",
    ].join("\n");
    const record = mismatch({ failure: { message, expected: { total: "10.00" }, actual: "first line\n\nlast line" } });
    const document = await open(failingWith(withRecords([{ position: FAILED, records: [record] }]), message, ours));

    expect(errorText(document)).toBe("the orders differ\n\nReceived length: 2\nMatcher: toEqual");
  });

  it("keeps a row's message when the step failed with another", async () => {
    const document = await open(failingWith(withRecords([{ position: FAILED, records: [mismatch()] }]), "the till is shut", ours));

    expect(document.querySelector(".as-failure")?.textContent).toContain("Object does not match the provided subset");
  });

  it("keeps the error's text diff when no record draws one", async () => {
    const document = await open(failingWith(withRecords([]), MATCH_MESSAGE, ours));

    expect(shownDiffs(document)).toHaveLength(0);
    expect(errorText(document)).toContain("- Expected");
    expect(errorText(document)).toContain("Expected:");
  });

  it.each([
    ["header", "Matcher: header"],
    ["check", undefined],
  ])("heads a failure of the matcher %s with its name, never a generic check", async (matcher, heading) => {
    const message = "the response's etag differs\n\nMatcher: check";
    const record = row({ matcher, label: "etag", expected: "'a1'", passed: false, failure: { message } });
    const document = await open(failingWith(withRecords([{ position: FAILED, records: [record] }]), message, ours));

    const shown = document.getElementById("app")?.textContent ?? "";
    expect(shown).not.toContain("Matcher: check");
    expect(errorText(document).includes("Matcher:")).toBe(heading !== undefined);
    if (heading) {
      expect(errorText(document)).toContain(heading);
    }
    expect(texts(document)[0]).toBe(matcher === "check" ? "etag 'a1'" : "etag is 'a1'");
  });

  it.each([
    [{ withheld: true }, "values withheld"],
    [{ masked: true, expected: "'‹masked›'" }, "values masked"],
    [{ masked: true, failure: { message: "m", expected: "a1", actual: "Bearer ‹BARISTA_TOKEN›" } }, "values masked"],
    // Only the record's own field says a value was masked: text that looks like a mask does not.
    [{ expected: "'‹masked›'" }, undefined],
    [{}, undefined],
  ])("says about a row %o: %s", async (extra, note) => {
    const record = row({ label: "token", passed: false, failure: { message: "m" }, ...extra });
    const document = await open(failingWith(withRecords([{ position: FAILED, records: [record] }]), "m", ours));

    expect(document.querySelector(".as-note")?.textContent).toBe(note);
  });

  it("says a table's rows and columns, with the compared cells folded", async () => {
    const compared = { columns: ["drink"], rows: 1, actual: "[ { drink: 'Latte' } ]" };
    const record = row({ matcher: "toMatchTable", label: "lines", passed: false, compared, failure: { message: "m" } });
    const document = await open(failingWith(withRecords([{ position: FAILED, records: [record] }]), "m", ours));

    expect(texts(document)[0]).toBe("lines matches the table (1 row: drink)");
    const folded = [...document.querySelectorAll(".as details.as-more")].find((each) => each.textContent?.startsWith("compared"));
    expect(folded?.hasAttribute("open")).toBe(false);
    expect(folded?.textContent).toContain("Latte");
  });

  it("names an attachment's type in words, with the media type on hover", async () => {
    const envelopes = withRecords([{ position: PASSED, records: [row({ label: "first" })] }]);
    const at = envelopes.findIndex((e) => e.attachment?.body.includes('"first"'));
    const base = envelopes[at] as Envelope;
    const extra = (mediaType: string, fileName?: string): Envelope =>
      ({ attachment: { ...base.attachment, mediaType, fileName, body: "drawer opened" } }) as unknown as Envelope;
    envelopes.splice(
      at + 1,
      0,
      extra("text/x.cucumber.log+plain;level=warn;source=console"),
      extra("text/plain", "till.txt")
    );
    const document = await open(envelopes);
    const step = document.querySelector(".asserts, .as-count")?.closest(".step") ?? document.body;

    const names = [...step.querySelectorAll(".att summary [title]")].map((each) => [each.textContent, each.getAttribute("title")]);
    expect(names).toEqual([["Text", "text/plain"]]);
    const console = step.querySelector(".logline");
    expect(console?.textContent).toBe("Console · drawer opened");
    expect(console?.querySelector("[title]")?.getAttribute("title")).toBe("text/x.cucumber.log+plain;level=warn;source=console");
    expect(step.textContent).not.toContain("x.cucumber");
    expect(step.textContent).toContain("till.txt");
  });

  const folded = (document: ReportDocument): Element | undefined =>
    [...document.querySelectorAll(".as details.as-more")].find((each) => each.textContent?.startsWith("compared"));
  const cellsOf = (within: Element | undefined): (string | null)[][] =>
    [...(within?.querySelectorAll("table.gt tr") ?? [])].map((tr) => [...tr.querySelectorAll("th, td")].map((cell) => cell.textContent));

  it("draws a table's compared cells as a table, folded, with what looks like a secret masked", async () => {
    const compared = {
      columns: ["drink", "key"],
      rows: 2,
      cells: [
        ["tea", "sk_live_abc123XYZ"],
        ["latte", "‹masked›"],
      ],
    };
    const record = row({ matcher: "toMatchTable", label: "lines", compared, masked: true });
    const document = await open(failingWith(withRecords([{ position: FAILED, records: [record] }]), "m", ours));

    expect(texts(document)[0]).toBe("lines matches the table (2 rows: drink, key)");
    expect(folded(document)?.hasAttribute("open")).toBe(false);
    expect(cellsOf(folded(document))).toEqual([
      ["drink", "key"],
      ["tea", "•••• redacted"],
      ["latte", "‹masked›"],
    ]);
    expect(folded(document)?.querySelectorAll("th")).toHaveLength(2);
  });

  it("says only the rows and columns of a table record without cells", async () => {
    const record = row({ matcher: "toMatchTable", label: "lines", compared: { columns: ["drink"], rows: 3 } });
    const document = await open(failingWith(withRecords([{ position: FAILED, records: [record] }]), "m", ours));

    expect(texts(document)[0]).toBe("lines matches the table (3 rows: drink)");
    expect(folded(document)).toBeUndefined();
  });

  const FRAMES = [
    "    at src/suite.ts:12:89",
    "    at async runStep (file:///project/node_modules/runner.js:10:5)",
    "    at Object.<anonymous> (src/steps.ts:3:1)",
    "    at async Promise.all (index 0)",
  ].join("\n");

  it.each([
    ["a value on one line", "ensure(received).toBe(expected)\n\nExpected: 2\nReceived: 1", "ensure(received).toBe(expected)"],
    ["a text diff", MATCH_MESSAGE, "ensure(received).toMatchObject(expected)\nObject does not match the provided subset"],
  ])("keeps every stack frame of a message that ends with %s", async (_, message, head) => {
    const envelopes = failingWith(withRecords([{ position: FAILED, records: [mismatch({ failure: { message, expected: 2, actual: 1 } })] }]), message, ours).map(
      (envelope): Envelope => {
        const exception = envelope.testStepFinished?.testStepResult.exception;
        if (exception) {
          exception.stackTrace = `EnsureError: ${message}\n${FRAMES}`;
        }
        return envelope;
      }
    );
    const document = await open(envelopes);
    [...document.querySelectorAll<HTMLElement>(".disc-btn")].find((each) => each.textContent?.includes("Stack trace"))?.click();
    await scheduler.flush();

    expect(document.querySelector("pre.stack")?.textContent).toBe(`EnsureError: ${head}\n${FRAMES}`);
    expect(errorText(document)).toBe(head);
  });

  /** What `ensure` really throws and records in a step, taken the way a run takes them. */
  const recordedBy = async (assert: () => void): Promise<{ record: AssertionRow; message: string }> => {
    const records: AssertionRow[] = [];
    registerTestListener({
      onAttachment: ({ event }) => {
        if (event.mediaType === ASSERTION_MEDIA_TYPE) {
          records.push(JSON.parse(event.body) as AssertionRow);
        }
      },
    });
    const scope = createAttachmentScope({ pickle: { feature: {}, scenario: {} } as never, step: { id: "s" } as never });
    let message = "";
    await runInStepScope(() => scope.run(assert)).catch((error: unknown) => {
      message = (error as Error).message;
    });
    return { record: records[0] as AssertionRow, message };
  };

  const orders = (last: number): number[] => [...Array.from({ length: 100 }, (_, index) => index), last];

  it("keeps a visible difference when the record cuts the one there was", async () => {
    const { record, message } = await recordedBy(() => ensure(orders(777)).toEqual(orders(999)));
    expect(record.failure?.expected).toEqual(record.failure?.actual);

    const document = await open(failingWith(withRecords([{ position: FAILED, records: [record] }]), message, ours));

    expect(errorText(document)).toContain("999");
    expect(errorText(document)).toContain("777");
    expect(errorText(document)).toContain("- Expected");
    // Two sides that read the same are not a diff.
    expect(shownDiffs(document)).toHaveLength(0);
  });

  it.each([
    ["the record says it was cut", { lossy: true }, 2, 1],
    ["both sides read the same", { expected: { total: 1 }, actual: { total: 1 } }, 1, 0],
  ])("keeps the error's comparison when %s", async (_, failure, actual, diffs) => {
    const record = mismatch({ failure: { message: MATCH_MESSAGE, expected: { total: 1 }, actual: { total: actual }, ...failure } });
    const document = await open(failingWith(withRecords([{ position: FAILED, records: [record] }]), MATCH_MESSAGE, ours));

    expect(errorText(document)).toContain("Expected:");
    expect(errorText(document)).toContain("- Expected");
    expect(shownDiffs(document)).toHaveLength(diffs);
  });

  /** What the step's error and its opened stack trace read. */
  const openedStack = async (document: ReportDocument): Promise<string> => {
    [...document.querySelectorAll<HTMLElement>(".disc-btn")].find((each) => each.textContent?.includes("Stack trace"))?.click();
    await scheduler.flush();
    return document.querySelector("pre.stack")?.textContent ?? "";
  };
  const comparison = (head: string, expected: number, actual: number): string =>
    `${head}\n\nExpected: ${expected}\nReceived: ${actual}`;
  const caught = (message: string): AssertionRow => mismatch({ matcher: "toBe", failure: { message, expected: 1, actual: 2 } });

  it.each([
    ["another library's assertion", "expect(received).toBe(expected)"],
    ["another ensure the step did not record", "ensure(received).toBe(expected)"],
  ])("keeps the values of %s, thrown after a caught ensure", async (_, head) => {
    const record = caught(comparison("ensure(received).toBe(expected)", 1, 2));
    const thrown = comparison(head, 200, 500);
    const document = await open(failingWith(withRecords([{ position: FAILED, records: [record] }]), thrown, ours));

    expect(errorText(document)).toBe(thrown);
    expect(await openedStack(document)).toContain("Expected: 200\nReceived: 500");
    // The caught one still shows in its own row.
    expect(shownDiffs(document)).toHaveLength(1);
  });

  const MAPPED = "mapped in src/pack.ts:4 → response 'the order' header \"etag\" mismatch";
  const soft = comparison("ensure(received).toBe(expected)", 1, 2);

  it.each([
    ["is the error's own", soft, soft],
    ["starts the error", soft, `${soft}\n\nthe till was open`],
    ["was cut in the record", `${soft.slice(0, -3)}…`, soft],
    ["follows a mapped check's first line", soft, `${MAPPED}\n${soft}\n\n'the order'\n  ← 200 OK`],
    ["is listed in a soft summary", soft, `1 assertion failed\n\n1) toBe\n${soft.replace(/^(?=.)/gmu, "   ")}`],
  ])("removes the values from the error when the record's message %s", async (_, message, thrown) => {
    const document = await open(failingWith(withRecords([{ position: FAILED, records: [caught(message)] }]), thrown, ours));

    expect(errorText(document)).not.toContain("Expected:");
    expect(errorText(document)).not.toContain("Received:");
  });

  it("shows a hook's assertions the same way", async () => {
    const document = await open(withRecords([{ position: 0, records: [row({ label: "till", expected: "'open'" })] }]));
    [...document.querySelectorAll<HTMLElement>(".disc-btn")].find((each) => each.textContent?.includes("Before hooks"))?.click();
    await scheduler.flush();
    const hook = document.querySelector(".step.hook");
    expect(hook?.querySelector(".as-count")?.textContent?.trim()).toBe("1 assertion");
  });

  it("keeps a space between a hook group's tally and its time, for text readers", async () => {
    const document = await open(withRecords([]));
    const group = [...document.querySelectorAll<HTMLElement>(".disc-btn")].find((each) => each.textContent?.includes("Before hooks"));
    expect(group?.querySelector(".disc-sum")?.textContent).toMatch(/passed \S/u);
  });
});
