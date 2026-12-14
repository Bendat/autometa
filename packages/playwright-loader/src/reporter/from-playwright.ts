import { isAbsolute, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { isFrameworkStackFile } from "@autometa/errors/node";
import {
  createRelativiser,
  fileUrlToPath,
  type ScenarioView,
  type ViewAttempt,
  type ViewError,
  type ViewFrame,
  type ViewItem,
  type ViewLocation,
  type ViewLogEntry,
} from "@autometa/messages/view";
import type { TestCase, TestError, TestResult, TestStep } from "@playwright/test/reporter";

/**
 * Everything the reporter needs to know about what Playwright gave it, as functions of Playwright's objects (D-136): the
 * view a test carries, a view drawn from the step tree when a test carries none, the console put under its step, and what
 * Playwright knows better than the view.
 */

/** The name of the attachment that carries a scenario's view (D-135 item 7). It starts with an underscore, so Playwright's own reports leave it out. */
export const VIEW_ATTACHMENT = "_autometa-scenario";

/** How a file is written in a view: relative to the project's root, with forward slashes. */
export type Relativise = (file: string) => string;

export const relativiserFor = (root: string): Relativise => createRelativiser(root);

const toPosix = (path: string): string => path.replace(/\\/gu, "/");

// ---- the view a test carries ------------------------------------------------------------------------------------------

/** The view a result carries, or `undefined` when it carries none (a plain test) or one this reporter cannot read. */
export function readView(result: TestResult): ScenarioView | undefined {
  const attachment = result.attachments.find((candidate) => candidate.name === VIEW_ATTACHMENT);
  if (attachment?.body === undefined) {
    return undefined;
  }
  try {
    const view = JSON.parse(attachment.body.toString("utf8")) as ScenarioView;
    return view.version === 1 && Array.isArray(view.attempts) ? view : undefined;
  } catch {
    return undefined;
  }
}

// ---- which hooks are the user's -------------------------------------------------------------------------------------------

/** The title of a hook: its kind, then its name when it has one (`Before: open the till`, `BeforeFeature`, `After`). */
const HOOK_TITLE = /^(?:Before|After)(?:Step|Feature|Rule|ScenarioOutline|All|Run|Worker)?(?:: .+)?$/u;

/**
 * Whether a hook is Autometa's own: it has no name, and it is not located in the user's files. Autometa's own hooks (the ones
 * the DSL registers for a world's fixtures and teardown) are unnamed and are written in the framework's source, so a hook the
 * user wrote is told by either: a name (`Before: open the till`), or a location that is the project's (`isFrameworkStackFile`,
 * the rule every report uses for whose frame is whose). A hook that failed is always shown, whoever wrote it.
 */
export function isOwnHook(item: { readonly text: string; readonly location?: ViewLocation | undefined }, root: string): boolean {
  if (item.text.includes(": ")) {
    return false;
  }
  if (item.location === undefined) {
    return true;
  }
  const { file } = item.location;
  return isFrameworkStackFile(isAbsolute(file) ? file : resolve(root, file));
}

/** The view without the hooks that are Autometa's own, unless one of them failed. */
export function withoutOwnHooks(view: ScenarioView, root: string): ScenarioView {
  const keep = (item: ViewItem): boolean => item.kind !== "hook" || item.status === "failed" || !isOwnHook(item, root);
  return { ...view, attempts: view.attempts.map((attempt) => ({ ...attempt, items: attempt.items.filter(keep) })) };
}

// ---- a view drawn from the step tree -----------------------------------------------------------------------------------------

const isSkipped = (step: TestStep): boolean => step.annotations.some((annotation) => annotation.type === "skip");

const isFeatureFile = (file: string | undefined): boolean => file !== undefined && file.endsWith(".feature");

/** `Given the customer is Maya` is the keyword `Given ` and the text `the customer is Maya`. */
function splitKeyword(title: string): { keyword?: string; text: string } {
  const space = title.indexOf(" ");
  return space > 0 ? { keyword: title.slice(0, space + 1), text: title.slice(space + 1) } : { text: title };
}

/** Playwright writes colour into its messages. The renderer colours by status, so the text goes in plain. */
const plain = (text: string): string => stripVTControlCharacters(text);

function locationOf(file: string, line: number, column: number | undefined, relative: Relativise): ViewLocation {
  return { file: relative(file), line, ...(column !== undefined ? { column } : {}) };
}

/** The place a stack line says: `at fn (file:3:9)` and `at file:3:9` both have one. */
function placeOfFrame(text: string): { raw: string; file: string; line: number; column: number } | undefined {
  const open = text.lastIndexOf(" (");
  const inner = open >= 0 && text.endsWith(")") ? text.slice(open + 2, -1) : text.replace(/^\s*at\s+/u, "");
  const numbers: number[] = [];
  let rest = inner;
  while (numbers.length < 2) {
    const colon = rest.lastIndexOf(":");
    const tail = colon > 0 ? rest.slice(colon + 1) : "";
    if (tail.length === 0 || !/^\d+$/u.test(tail)) {
      break;
    }
    numbers.unshift(Number(tail));
    rest = rest.slice(0, colon);
  }
  const [line, column] = numbers;
  // `file:///C:/repo/a.ts` is `C:/repo/a.ts` and `file:///work/my%20project/a.ts` is `/work/my project/a.ts`: read as a path, whatever the
  // platform the reporter runs on, so the relativiser and the source reader find it. `raw` is how the frame wrote it.
  return line !== undefined && rest.length > 0 ? { raw: rest, file: fileUrlToPath(rest), line, column: column ?? 1 } : undefined;
}

/** What an error says: its message, or the value that was thrown when it was no `Error` (`throw "connection refused"` has no message or stack). */
const messageOf = (error: TestError): string => plain(error.message ?? error.value ?? "");

/** The error of a step or test as the renderer draws it: its name apart from its message, and its frames sorted by whose they are. */
export function viewErrorOf(error: TestError, relative: Relativise): ViewError {
  const message = messageOf(error);
  const colon = message.indexOf(": ");
  const head = colon > 0 ? message.slice(0, colon) : "";
  const named = /^[\w$.]+$/u.test(head) && /(?:Error|Exception)$/u.test(head);
  const frames: ViewFrame[] = plain(error.stack ?? "")
    .split("\n")
    .filter((line) => /^\s*at /u.test(line))
    .map((line) => {
      const place = placeOfFrame(line);
      const text = line.trim();
      if (place === undefined) {
        return { text, framework: true };
      }
      const shown = relative(place.file);
      return {
        text: shown === place.raw ? text : text.replace(place.raw, shown),
        location: locationOf(place.file, place.line, place.column, relative),
        framework: isFrameworkStackFile(place.file),
      };
    });
  const own = frames.find((frame) => !frame.framework);
  const given = error.location;
  const location =
    own?.location ??
    (given !== undefined && !isFrameworkStackFile(given.file) ? locationOf(given.file, given.line, given.column, relative) : undefined);
  return {
    name: named ? head : "Error",
    message: named ? message.slice(colon + 2) : message,
    ...(location !== undefined ? { location } : {}),
    frames,
  };
}

/** The `test.step`s a result shows at its top, looking into Playwright's own hook rows for the steps a user's hook made. */
function stepsOf(steps: readonly TestStep[]): TestStep[] {
  return steps.flatMap((step) => {
    if (step.category === "test.step") {
      return [step];
    }
    return step.category === "hook" ? stepsOf(step.steps) : [];
  });
}

/** Every step of a result, at any depth. */
const allStepsOf = (steps: readonly TestStep[]): TestStep[] => steps.flatMap((step) => [step, ...allStepsOf(step.steps)]);

/**
 * What a test failed with that no item shows: the errors of the result that no displayed step carries. Where Playwright has
 * the `expect` step a failure came from (a `expect.soft` outside any `test.step`), the item takes its title and place; any
 * other failure (a teardown's, say) is named by the first line of what it says.
 */
function failuresNoItemShows(
  result: TestResult,
  items: readonly ViewItem[],
  relative: Relativise
): { readonly errors: readonly TestError[]; readonly asItems: () => ViewItem[] } {
  const shown = new Set(items.flatMap((item) => (item.error !== undefined ? [item.error.message] : [])));
  const all = result.errors.length > 0 ? result.errors : result.error !== undefined ? [result.error] : [];
  const errors = all.filter((error) => !shown.has(viewErrorOf(error, relative).message));
  const asItems = (): ViewItem[] => {
    const expects = allStepsOf(result.steps).filter((step) => step.category === "expect" && step.error !== undefined);
    return errors.map((error) => {
      const step = expects.find((candidate) => candidate.error !== undefined && messageOf(candidate.error) === messageOf(error));
      if (step !== undefined) {
        return itemOf({ ...step, error }, relative);
      }
      const view = viewErrorOf(error, relative);
      return {
        kind: "step",
        text: view.message.split("\n")[0] ?? view.name,
        status: "failed",
        ...(view.location !== undefined ? { location: view.location } : {}),
        error: view,
        logs: [],
        attachments: [],
      };
    });
  };
  return { errors, asItems };
}

function itemOf(step: TestStep, relative: Relativise): ViewItem {
  const location = step.location ? locationOf(step.location.file, step.location.line, step.location.column, relative) : undefined;
  const gherkin = isFeatureFile(step.location?.file);
  const hook = !gherkin && HOOK_TITLE.test(step.title);
  const { keyword, text }: { keyword?: string; text: string } = gherkin ? splitKeyword(step.title) : { text: step.title };
  return {
    kind: hook ? "hook" : "step",
    ...(keyword !== undefined ? { keyword } : {}),
    text,
    status: step.error !== undefined ? "failed" : isSkipped(step) ? "skipped" : "passed",
    durationMs: step.duration,
    ...(location !== undefined ? { location } : {}),
    ...(step.error !== undefined ? { error: viewErrorOf(step.error, relative) } : {}),
    logs: [],
    attachments: [],
  };
}

/**
 * What a test's attempt is, as Playwright says it: `timedOut` and `failed` are failed, `skipped` and `interrupted` did not
 * run to the end.
 */
function attemptStatus(result: TestResult): ViewAttempt["status"] {
  switch (result.status) {
    case "passed":
      return "passed";
    case "failed":
    case "timedOut":
      return "failed";
    default:
      return "skipped";
  }
}

/** Why a test did not run: the reason it was skipped with, or that the run was interrupted. */
function reasonOf(test: TestCase, result: TestResult): string | undefined {
  if (result.status === "interrupted") {
    return "interrupted";
  }
  const skip = test.annotations.find((annotation) => annotation.type === "skip" || annotation.type === "fixme");
  return result.status === "skipped" ? skip?.description : undefined;
}

/**
 * A view for a test that carries none (a plain `*.spec.ts` test, a scenario that timed out before it ended, a scenario
 * Playwright skipped without running it), drawn from what Playwright gives: the `describe`s as headings with no keyword, the
 * `test.step`s as items, the step's error under its step, the stack's first frame of the project's for the code frame.
 */
export function viewFromPlaywright(test: TestCase, result: TestResult, relative: Relativise): ScenarioView {
  const [, , file = "", ...rest] = test.titlePath();
  const [first, ...others] = rest.slice(0, -1);
  const items = stepsOf(result.steps).map((step) => itemOf(step, relative));
  const status = attemptStatus(result);
  const reason = reasonOf(test, result);
  const unshown = failuresNoItemShows(result, items, relative);
  // One failure is the attempt's own (with its code frame); several are each an item, so that every one prints.
  const several = status === "failed" && unshown.errors.length > 1;
  const failure = unshown.errors[0];
  if (several) {
    items.push(...unshown.asItems());
  }
  return {
    version: 1,
    feature: { keyword: "", name: first ?? file, uri: `${file}\u0000${first ?? ""}` },
    ...(others.length > 0 ? { rule: { keyword: "", name: others.join(" › ") } } : {}),
    keyword: "",
    name: test.title,
    ...(test.location ? { location: locationOf(test.location.file, test.location.line, test.location.column, relative) } : {}),
    tags: [...(test.tags ?? [])],
    attempts: [
      {
        attempt: 0,
        status,
        durationMs: result.duration,
        ...(reason !== undefined ? { reason } : {}),
        items,
        ...(failure !== undefined && status === "failed" && !several ? { error: viewErrorOf(failure, relative) } : {}),
        logs: [],
      },
    ],
  };
}

// ---- what Playwright knows better than the view ----------------------------------------------------------------------------------

/** The statuses `endScenario` gives a scenario that has no pass or fail to report: the executor fails the host test, and keeps the richer status. */
const NO_VERDICT: ReadonlySet<string> = new Set(["inconclusive", "judge-error", "budget-exceeded"]);

/**
 * Playwright's own facts win where it knows more (D-136 item 5):
 *
 * - a scenario that timed out is failed, whatever the view says (the body may have ended after the timeout fired), with
 *   Playwright's message when no step or hook owns an error;
 * - a scenario the view gives no verdict (`inconclusive`, `judge-error`, `budget-exceeded`) keeps it when Playwright only says
 *   `failed`, which is how the executor fails the host test; a timeout is a separate failure, and overrides it;
 * - a test marked `test.fail()` that passed has failed the run: it is failed, and says it was expected to fail.
 */
export function reconcile(view: ScenarioView, test: TestCase, result: TestResult, relative: Relativise): ScenarioView {
  const last = view.attempts[view.attempts.length - 1];
  const unexpectedPass = result.status === "passed" && test.outcome() === "unexpected";
  const hostFailure = result.status === "timedOut" || result.status === "failed";
  if (last === undefined || (!unexpectedPass && !hostFailure)) {
    return view;
  }
  if (result.status === "failed" && NO_VERDICT.has(view.outcome?.status ?? last.status)) {
    return view;
  }
  const owned = last.error !== undefined || last.items.some((item) => item.error !== undefined);
  const unshown = owned ? undefined : failuresNoItemShows(result, last.items, relative);
  const failure = unshown?.errors[0];
  // One failure is the attempt's own; several (a test's soft assertions) are each an item, so that every one prints.
  const several = unshown !== undefined && unshown.errors.length > 1;
  const reported: ViewError | undefined = unexpectedPass
    ? { name: "Error", message: failure !== undefined ? messageOf(failure) : "Expected to fail, but passed.", frames: [] }
    : failure !== undefined
      ? viewErrorOf(failure, relative)
      : undefined;
  const fixed: ViewAttempt = {
    ...last,
    status: "failed",
    durationMs: last.durationMs ?? result.duration,
    ...(several && !unexpectedPass ? { items: [...last.items, ...unshown.asItems()] } : {}),
    ...(!owned && reported !== undefined && !(several && !unexpectedPass) ? { error: reported } : {}),
  };
  const outcome = view.outcome === undefined ? undefined : { ...view.outcome, status: "failed" as const };
  return { ...view, attempts: [...view.attempts.slice(0, -1), fixed], ...(outcome !== undefined ? { outcome } : {}) };
}

// ---- the console, under its step ------------------------------------------------------------------------------------------

/** A step that is open, as a view can find it: its file and line (the occurrence says which of the steps with that place). */
export interface StepKey {
  readonly file: string;
  readonly line: number;
  /** Zero-based: how many steps at this place had begun before this one in the test's result. */
  readonly occurrence: number;
}

/** One line the test wrote to the console, with the steps that were open when it did, innermost first. */
export interface ConsoleLine {
  readonly chain: readonly StepKey[];
  readonly level: "info" | "warn";
  readonly text: string;
  readonly at: number;
}

const samePlace = (shown: string, absolute: string): boolean => {
  const file = toPosix(shown);
  const full = toPosix(absolute);
  return full === file || full.endsWith(`/${file}`);
};

/** Puts each console line under the item of the view whose place is the step that was open; one that has no step goes to the attempt. */
export function withConsole(view: ScenarioView, lines: readonly ConsoleLine[]): ScenarioView {
  if (lines.length === 0) {
    return view;
  }
  const items = new Map<ViewItem, ViewLogEntry[]>();
  const loose: ViewLogEntry[] = [];
  const everyItem = view.attempts.flatMap((attempt) => attempt.items);
  for (const line of lines) {
    const entry: ViewLogEntry = { level: line.level, source: "console", text: line.text, at: line.at };
    let owner: ViewItem | undefined;
    for (const key of line.chain) {
      const here = everyItem.filter((item) => item.location?.line === key.line && samePlace(item.location.file, key.file));
      owner = here[key.occurrence] ?? here[here.length - 1];
      if (owner !== undefined) {
        break;
      }
    }
    if (owner === undefined) {
      loose.push(entry);
    } else {
      items.set(owner, [...(items.get(owner) ?? []), entry]);
    }
  }
  const byTime = (a: ViewLogEntry, b: ViewLogEntry): number => a.at - b.at;
  return {
    ...view,
    attempts: view.attempts.map((attempt, index) => ({
      ...attempt,
      items: attempt.items.map((item) => {
        const added = items.get(item);
        return added === undefined ? item : { ...item, logs: [...item.logs, ...added].sort(byTime) };
      }),
      logs: index === view.attempts.length - 1 && loose.length > 0 ? [...attempt.logs, ...loose].sort(byTime) : attempt.logs,
    })),
  };
}

/** Whether a step is one a console line can belong to: a `test.step` with a place. */
export function keyOf(step: TestStep, occurrence: number): StepKey | undefined {
  return step.category === "test.step" && step.location !== undefined
    ? { file: step.location.file, line: step.location.line, occurrence }
    : undefined;
}
