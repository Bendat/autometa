// The Steps tab folds repeated HTTP exchanges as the Timeline does: a report is built from a recorded run, opened in a
// DOM, and read like a reader would.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Envelope } from "@cucumber/messages";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fixturePath } from "./__tests__/helpers.js";
import { manualScheduler, openReport } from "./__tests__/open.js";
import { call, must, polls, RUN, SCENARIO, withCalls } from "./__tests__/polls.js";
import { ASSERTION_MEDIA_TYPE } from "./app/media-types.js";
import type { BuildReportOptions } from "./build.js";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "report-steps-fold-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const all = (within: Element, selector: string): HTMLElement[] =>
  [...within.querySelectorAll(selector)] as unknown as HTMLElement[];
const squash = (text: string | null): string => (text ?? "").replace(/\s+/g, " ").trim();

const LOG = { mediaType: "text/x.cucumber.log+plain", body: "waiting for the order" };

/** The When step's row on the Steps tab. */
async function steps(envelopes: readonly Envelope[], extra: Partial<BuildReportOptions> = {}) {
  const scheduler = manualScheduler();
  const document = await openReport(dir, RUN, `#/s/${SCENARIO.key}`, envelopes, extra, scheduler);
  const step = must(
    all(document as unknown as Element, ".step").find((row) => row.getAttribute("aria-label")?.includes("I ask the cafe"))
  );
  return { document, step, tick: () => scheduler.flush() };
}

/** What the step lists, top to bottom: folded lines, exchanges and logs. */
const listed = (step: Element): string[] =>
  all(step, ".att-fold-line, .att > summary, .logline").map((line) => squash(line.textContent));

const folds = (step: Element): HTMLElement[] => all(step, ".att-fold-line");
const exchanges = (step: Element): HTMLElement[] => all(step, "details.att");

describe("repeated requests in a step on the Steps tab", () => {
  it("fold to one line that says how many, and the slowest", async () => {
    const { step } = await steps(withCalls(polls()));
    expect(listed(step)).toEqual(["GET/orders/{id}× 40slowest 3 msShow calls"]);
    expect(exchanges(step)).toHaveLength(0);
    const button = must(all(step, "button.tl-fold")[0]);
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("aria-label")).toBe("Show calls: 40 of GET /orders/{id}");
  });

  it("unfold into the lines they were, and fold again", async () => {
    const { step, tick } = await steps(withCalls(polls()));
    const button = (): HTMLElement => must(all(step, "button.tl-fold")[0]);
    button().click();
    await tick();
    expect(button().getAttribute("aria-expanded")).toBe("true");
    expect(squash(button().textContent)).toBe("Hide calls");
    expect(exchanges(step)).toHaveLength(40);
    expect(squash(must(exchanges(step)[20]?.querySelector("summary")).textContent)).toContain("GET/orders/{id}2003 ms");
    button().click();
    await tick();
    expect(exchanges(step)).toHaveLength(0);
  });

  it("announce a flagged call while folded, and show it where it was", async () => {
    const { step, tick } = await steps(withCalls(polls((at) => (at === 7 ? 503 : 200))));
    expect(squash(must(folds(step)[0]).textContent)).toContain("1 flagged");
    must(all(step, "button.tl-fold")[0]).click();
    await tick();
    const statuses = exchanges(step).map((line) => squash(must(line.querySelector("summary .code")).textContent));
    expect(statuses.indexOf("503")).toBe(7);
    expect(statuses.filter((status) => status === "503")).toHaveLength(1);
  });

  it("are split by a log between them, and the order is kept", async () => {
    const calls = Array.from({ length: 6 }, (_, at) => call(12 + at * 5, 1, at === 2 ? { then: LOG } : {}));
    const { step } = await steps(withCalls(calls));
    expect(listed(step)).toEqual([
      "GET/orders/{id}× 3slowest 1 msShow calls",
      "Log · waiting for the order",
      "GET/orders/{id}× 3slowest 1 msShow calls",
    ]);
  });

  it("are not split by an assertion, which is listed above them", async () => {
    const then = { mediaType: ASSERTION_MEDIA_TYPE, body: JSON.stringify({ matcher: "toBe", passed: true }) };
    const calls = Array.from({ length: 3 }, (_, at) => call(12 + at * 5, 1, { then }));
    const { step } = await steps(withCalls(calls));
    expect(folds(step)).toHaveLength(1);
  });

  it("stay a line each in a run of two", async () => {
    const { step } = await steps(withCalls([call(20, 2), call(30, 2)]));
    expect(folds(step)).toHaveLength(0);
    expect(exchanges(step)).toHaveLength(2);
  });

  it("do not fold one method into another, nor paths that take turns", async () => {
    const methods = await steps(withCalls([call(20, 2), call(30, 2, { method: "DELETE" }), call(40, 2)]));
    expect(folds(methods.step)).toHaveLength(0);
    const turns = await steps(
      withCalls(Array.from({ length: 6 }, (_, at) => call(12 + at * 5, 1, { template: at % 2 ? "/stock" : "/orders/{id}" })))
    );
    expect(folds(turns.step)).toHaveLength(0);
    expect(exchanges(turns.step)).toHaveLength(6);
  });

  it("keep each transcript with its exchange, and fold on the written path when there is no template", async () => {
    const calls = [1, 2, 3].map((at) => call(12 + at * 5, 1, { template: undefined, transcript: "/orders/7" }));
    const { step, tick } = await steps(withCalls(calls));
    expect(listed(step)).toEqual(["GET/orders/7× 3slowest 1 msShow calls"]);
    must(all(step, "button.tl-fold")[0]).click();
    await tick();
    expect(exchanges(step)).toHaveLength(3);
    for (const line of exchanges(step)) {
      expect(squash(must(line.querySelector("pre.xchg")).textContent)).toBe("> /orders/7");
    }
  });

  it("do not fold written paths that differ", async () => {
    const calls = [1, 2, 3].map((at) => call(12 + at * 5, 1, { template: undefined, transcript: `/orders/${at}` }));
    const { step } = await steps(withCalls(calls));
    expect(folds(step)).toHaveLength(0);
  });
});

/** A panel module that registers these exchange notes, each written as the source of a function. */
async function notes(name: string, ...registered: string[]): Promise<Partial<BuildReportOptions>> {
  const file = join(dir, name);
  const register = registered.map((note) => `api.registerExchangeNote(${note});`).join(" ");
  await writeFile(file, `export default { apiVersion: 1, register(api) { ${register} } };`);
  return { panels: [file] };
}

const NOTE_ERRORS = `(id, exchange) => exchange.status >= 400 ? "look at the order service" : null`;

describe("exchange notes in a folded run", () => {
  it("are counted on the folded line, and shown when it unfolds", async () => {
    const panels = await notes("errors.mjs", NOTE_ERRORS);
    const { step, tick } = await steps(withCalls(polls((at) => (at === 7 || at === 9 ? 503 : 200))), panels);
    expect(listed(step)).toEqual(["GET/orders/{id}× 40slowest 3 ms2 flagged· 2 notesShow calls"]);
    expect(all(step, ".xnote")).toHaveLength(0);
    must(all(step, "button.tl-fold")[0]).click();
    await tick();
    expect(all(step, ".xnote")).toHaveLength(2);
  });

  it("are said quietly: only what is wrong draws the eye", async () => {
    const panels = await notes("quiet.mjs", NOTE_ERRORS);
    const { step } = await steps(withCalls(polls((at) => (at === 7 ? 503 : 200))), panels);
    const marked = all(must(folds(step)[0]), ".tl-wrong").map((mark) => squash(mark.textContent));
    expect(marked).toEqual(["1 flagged"]);
  });

  it("count each note on each exchange, and say one in the singular", async () => {
    const one = await steps(withCalls(polls((at) => (at === 7 ? 503 : 200))), await notes("one.mjs", NOTE_ERRORS));
    expect(squash(must(folds(one.step)[0]).textContent)).toContain("· 1 note");
    expect(squash(must(folds(one.step)[0]).textContent)).not.toContain("1 notes");
    const two = await steps(
      withCalls([call(20, 2), call(30, 2), call(40, 2)]),
      await notes("two.mjs", `() => "first"`, `() => "second"`)
    );
    expect(squash(must(folds(two.step)[0]).textContent)).toContain("· 6 notes");
  });

  it("are not mentioned when there are none", async () => {
    const panels = await notes("none.mjs", `() => null`, `() => false`, `() => undefined`);
    const { step } = await steps(withCalls(polls()), panels);
    expect(squash(must(folds(step)[0]).textContent)).not.toContain("note");
  });

  it("include one that fails to draw, so its card is not hidden silently", async () => {
    const panels = await notes("broken.mjs", `(id, exchange) => { if (exchange.status === 503) throw new Error("note broke"); return null; }`);
    const { step } = await steps(withCalls(polls((at) => (at === 7 ? 503 : 200))), panels);
    expect(squash(must(folds(step)[0]).textContent)).toContain("· 1 note");
  });
});

/**
 * A secret-shaped value with its first letter written as a JSON escape. The report masks each line of the stream as it
 * reads it, which cannot see such a value: only a view that masks what it has parsed can.
 */
const escaped = (body: string): string => body.replaceAll("sk_live_", "\\u0073k_live_");
const SECRET = "sk_live_pathsecret";

function withEscapedSecret(count: number): Envelope[] {
  const calls = Array.from({ length: count }, (_, at) => call(12 + at * 5, 1, { template: `/orders/${SECRET}` }));
  return withCalls(calls).map((envelope): Envelope => {
    const { attachment } = envelope;
    if (!attachment?.mediaType.includes("http-exchange")) return envelope;
    const record = JSON.parse(attachment.body) as Record<string, unknown>;
    const redirects = [{ status: 302, url: `http://cafe.test/${SECRET}`, location: `/moved/${SECRET}` }];
    return { attachment: { ...attachment, body: escaped(JSON.stringify({ ...record, redirects })) } };
  });
}

describe("a secret in a request's path", () => {
  it("never appears on a single exchange's line or in what it opens to", async () => {
    const { step } = await steps(withEscapedSecret(1));
    expect(step.innerHTML).toContain("/orders/•••• redacted");
    expect(step.innerHTML).not.toContain("pathsecret");
  });

  it("never appears on a folded line, its button, or its calls", async () => {
    const { step, tick } = await steps(withEscapedSecret(3));
    expect(step.innerHTML).toContain("/orders/•••• redacted");
    expect(step.innerHTML).not.toContain("pathsecret");
    must(all(step, "button.tl-fold")[0]).click();
    await tick();
    expect(exchanges(step)).toHaveLength(3);
    expect(step.innerHTML).not.toContain("pathsecret");
  });

  it("never appears on the Timeline", async () => {
    const { document, tick } = await steps(withEscapedSecret(3));
    must(
      ([...document.querySelectorAll('[role="tab"]')] as unknown as HTMLElement[]).find((tab) => tab.textContent === "Timeline")
    ).click();
    await tick();
    const view = must(document.querySelector(".tl"));
    expect(view.outerHTML).toContain("/orders/•••• redacted");
    expect(view.outerHTML).not.toContain("pathsecret");
  });

  it("never appears in what a coverage file says", async () => {
    const file = join(dir, "secret.coverage.json");
    const doc = JSON.parse(await readFile(fixturePath("api-coverage.coverage.json"), "utf8")) as {
      operations: { path: string }[];
    };
    must(doc.operations[0]).path = `/orders/${SECRET}`;
    await writeFile(file, escaped(JSON.stringify(doc)));
    const scheduler = manualScheduler();
    const document = await openReport(dir, "api-coverage-run", "#/coverage", undefined, { coverage: [file] }, scheduler);
    // Booleans: a failed comparison of the whole page would spend minutes on its diff.
    const page = document.documentElement.outerHTML;
    expect(page.includes("/orders/•••• redacted")).toBe(true);
    expect(page.includes(SECRET)).toBe(false);
  });
});
