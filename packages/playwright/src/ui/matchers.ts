// Web-first matchers on `ensure`: each hands its check to Playwright's `expect`, which does the waiting and retrying.
import { inspect, stripVTControlCharacters } from "node:util";

import { EnsureError, toMilliseconds, type Duration, type Matcher } from "@autometa/assertions";
import type { MatcherDef } from "@autometa/suite-tree";
import { defineContextMatcher, type ContextMatcherContext } from "@autometa/suite-tree/internal";
import { expect, test, type Locator, type Page } from "@playwright/test";

import type { Located, UIElement } from "./bound";
import { patienceIn } from "./patience";

/** What every locator matcher takes. */
export interface SeeOptions {
  /** How long to wait for it to hold: milliseconds, or `"500ms"`, `"5s"`, `"1m"`. Default: Playwright's `expect.timeout`. */
  readonly within?: Duration;
  /** What the failure and the report call the subject. Default: the declaration's path. */
  readonly label?: string;
}

/** A Playwright `Locator`, or anything `on(...)` bound. */
export type Locatable = Locator | Located;

/** A Playwright `Page`, or a page `on(...)` bound. */
export type PageSubject = Page | (UIElement<"page"> & { readonly page: Page });

// ------------------------------------------------------------------------------------------------ what a subject is

const isBound = (subject: Locatable | PageSubject): subject is Located =>
  typeof (subject as { readonly path?: unknown }).path === "string";

const locatorOf = (subject: Locatable): Locator => (isBound(subject) ? subject.locator : subject);

// By what a bound thing has, never by a child's name: a page may declare a child called `goto`.
const pageOf = (subject: PageSubject): Page => (isBound(subject) ? (subject as { readonly page: Page }).page : subject);

/** What a subject nobody named is called: its declaration's path, or else the locator as Playwright writes it. */
const nameOf = (subject: Locatable | PageSubject): string => {
  if (isBound(subject)) return subject.path;
  return "goto" in subject ? "page" : String(subject);
};

// ------------------------------------------------------------------------------------------------ one call

/** Playwright's own `expect.timeout` where no config is read. */
const PLAYWRIGHT_DEFAULT = 5000;

const inPlaywrightTest = (): boolean => {
  try {
    test.info();
    return true;
  } catch {
    return false;
  }
};

/** The patience of the participant whose browser the subject is in. */
const lookerPatience = (subject: Locatable | PageSubject): Duration | undefined => {
  const page = isBound(subject) ? subject.locator.page?.() : "goto" in subject ? subject : subject.page?.();
  return patienceIn(page?.context?.());
};

/** What the check was asked to wait, in milliseconds: `within`, else the patience of the participant looking. */
const asked = ({ options, subject }: Call): number | undefined => {
  if (options?.within !== undefined) return toMilliseconds(options.within, "within");
  const theirs = lookerPatience(subject);
  return theirs === undefined ? undefined : toMilliseconds(theirs, "patience");
};

// Playwright reads 0 as "no limit"; `within: 0` means look once.
const timeoutOf = (milliseconds: number | undefined): { timeout?: number } =>
  milliseconds === undefined ? {} : { timeout: Math.max(1, milliseconds) };

/**
 * How long Playwright's own matchers are given, and with {@link asked} the one place that says: what was asked, or else
 * nothing, which leaves Playwright its own `expect.timeout`.
 *
 * None outlasts a step that has a timeout: `expect` takes no signal, so it would go on retrying after the step had
 * ended. With nothing asked, in a Playwright test it is left alone, as the config's `expect.timeout` cannot be read.
 * This is not for `expect.poll`, which gives up as soon as its next try would not fit, and so before the step does.
 */
const patience = (call: Call): { timeout?: number } => {
  const { deadline } = call.context;
  const within = asked(call);
  if (deadline === undefined) return timeoutOf(within);
  const wanted = within ?? (inPlaywrightTest() ? undefined : PLAYWRIGHT_DEFAULT);
  // A moment past the deadline, so that the step fails with its own timeout and not with this check's.
  return timeoutOf(wanted === undefined ? undefined : Math.min(wanted, Math.ceil(deadline - performance.now()) + 100));
};

const written = (value: unknown): string => inspect(value, { depth: 2, breakLength: Infinity });

interface Call {
  /** The matcher as the chain has it. */
  readonly name: string;
  /** Its arguments, without the options. */
  readonly args: readonly unknown[];
  readonly options: SeeOptions | undefined;
  readonly context: ContextMatcherContext;
  readonly subject: Locatable | PageSubject;
}

const labelOf = ({ options, context, subject }: Call): string => options?.label ?? context.label ?? nameOf(subject);

/** A failure of one of these matchers, headed as the built-ins head theirs, with what Playwright said below. */
function failure(call: Call, said: string, values: { readonly actual?: unknown; readonly expected?: unknown } = {}): EnsureError {
  const label = labelOf(call);
  const not = call.context.isNot ? ".not" : "";
  const head = `ensure(${label})${not}.${call.name}(${call.args.map(written).join(", ")})`;
  const error = new EnsureError({ matcher: call.name, message: `${head}\n\n${said}`, receivedLabel: label });
  // Set afterwards: Playwright's message already shows both, and the record's diff still gets them.
  return Object.assign(error, values);
}

interface PlaywrightFailure {
  readonly message: string;
  readonly matcherResult: { readonly actual?: unknown; readonly expected?: unknown };
}

/** An error `expect` threw as a verdict. Anything else, such as a closed page's, is not one. */
const isVerdict = (error: unknown): error is Error & PlaywrightFailure => error instanceof Error && "matcherResult" in error;

/** Runs one of Playwright's matchers, negated as the chain is, and fails as a matcher of `ensure` does. */
async function delegate<T>(
  call: Call,
  target: T,
  check: (assertion: ReturnType<typeof expect<T>>, wait: { timeout?: number }) => Promise<void>
): Promise<void> {
  call.context.annotate?.({ label: labelOf(call), args: call.args, delegate: "playwright" });
  const assertion = expect(target);
  try {
    await check(call.context.isNot ? (assertion.not as typeof assertion) : assertion, patience(call));
  } catch (error) {
    if (!isVerdict(error)) throw error;
    const { actual, expected } = error.matcherResult;
    throw failure(call, stripVTControlCharacters(error.message), {
      ...(actual !== undefined ? { actual } : {}),
      ...(expected !== undefined ? { expected } : {}),
    });
  }
}

// ------------------------------------------------------------------------------------------------ text a matcher value judges

const isMatcher = (value: unknown): value is Matcher<string> =>
  typeof (value as { asymmetricMatch?: unknown } | null)?.asymmetricMatch === "function";

/** The string or pattern a matcher value stands for, where Playwright can be asked the same question. */
function asPlaywright(matcher: Matcher<string>): { readonly name: "toContainText" | "toHaveText"; readonly expected: string | RegExp } | undefined {
  const { sample } = matcher as unknown as { readonly sample?: unknown };
  const kind = String(matcher);
  if (kind === "StringContaining" && typeof sample === "string") return { name: "toContainText", expected: sample };
  if (kind === "StringMatching" && sample instanceof RegExp) return { name: "toHaveText", expected: sample };
  return undefined;
}

/** A matcher value as a failure and a record list it: one of `is`'s own says its name only, so its sample follows. */
function shown(matcher: Matcher<string>): readonly unknown[] {
  const { sample } = matcher as unknown as { readonly sample?: unknown };
  return sample === undefined ? [matcher] : [matcher, sample];
}

/** `textContent` as `toHaveText` compares it. */
const normalized = (text: string): string => text.replace(/[\u200b\u00ad]/g, "").replace(/\s+/g, " ").trim();

/**
 * A matcher value Playwright has no question for, asked of the element's text with `expect.poll`. As with `toHaveText`,
 * there has to be one element, whether the chain is negated or not.
 */
async function polled(call: Call, subject: Locatable, matcher: Matcher<string>): Promise<void> {
  const locator = locatorOf(subject);
  const label = labelOf(call);
  const { isNot, annotate, signal } = call.context;
  const wanted = shown(matcher);
  const said = wanted.map(written).join(" ");
  let attempts = 0;
  let received = "";
  const look = async (): Promise<"met" | "unmet"> => {
    // Nothing outside a Playwright test would stop this once its step had timed out. Throwing ends `expect.poll`.
    signal?.throwIfAborted();
    attempts += 1;
    const texts = await locator.allTextContents();
    const [first] = texts;
    if (first === undefined || texts.length > 1) {
      received = first === undefined ? "<element(s) not found>" : `<${texts.length} elements: one is expected>`;
      return "unmet";
    }
    const text = normalized(first);
    received = written(text);
    return matcher.asymmetricMatch(text) !== isNot ? "met" : "unmet";
  };
  annotate?.({ label, args: wanted, mode: "polled" });
  // The first look is made before the clock starts, so that a short `within` still judges the page once, as
  // Playwright's own matchers do.
  let ready: "met" | "unmet" | undefined = await look();
  let broke: { readonly error: unknown } | undefined;
  const next = async (): Promise<"met" | "unmet"> => {
    const seen = ready;
    ready = undefined;
    if (seen !== undefined) return seen;
    try {
      return await look();
    } catch (error) {
      broke = { error };
      throw error;
    }
  };
  try {
    const message = `${label}${isNot ? " not" : ""} ${call.name} ${said}`;
    await expect.poll(next, { message, ...timeoutOf(asked(call)) }).toBe("met");
  } catch (error) {
    if (broke) throw broke.error;
    const log = stripVTControlCharacters((error as Error).message).split(/Call Log:\n/i)[1] ?? "";
    throw failure(
      { ...call, args: wanted },
      [
        `Expected: text ${isNot ? "not " : ""}matching ${said} (polled)`,
        `Received: ${received}`,
        `Locator: ${String(locator)}`,
        "Call log:",
        log.trimEnd(),
      ].join("\n")
    );
  } finally {
    annotate?.({ attempts });
  }
}

// ------------------------------------------------------------------------------------------------ the matchers

/** An asynchronous matcher that proves nothing about its subject. */
type Check<Subject, Args extends readonly unknown[]> = MatcherDef<Subject, Readonly<Args>, never, true>;
type StateCheck = Check<Locatable, [options?: SeeOptions | undefined]>;
type TextCheck<Subject> = Check<Subject, [expected: string | RegExp, options?: SeeOptions | undefined]>;

/** The type of {@link locatorMatchers}. */
export interface LocatorMatchers {
  readonly toBeVisible: StateCheck;
  readonly toBeHidden: StateCheck;
  readonly toBeEnabled: StateCheck;
  readonly toBeDisabled: StateCheck;
  readonly toBeChecked: StateCheck;
  /** The element's whole text, with spaces collapsed. */
  readonly toHaveText: Check<Locatable, [expected: string | RegExp | Matcher<string>, options?: SeeOptions | undefined]>;
  readonly toContainText: TextCheck<Locatable>;
  readonly toHaveValue: TextCheck<Locatable>;
  /** How many elements the locator matches: a bound list's items. */
  readonly toHaveCount: Check<Locatable, [expected: number, options?: SeeOptions | undefined]>;
  /** The element has the attribute, with that value where one is given. */
  readonly toHaveAttribute: Check<Locatable, AttributeArgs>;
  readonly toHaveURL: TextCheck<PageSubject>;
  readonly toHaveTitle: TextCheck<PageSubject>;
}

type StateName = "toBeVisible" | "toBeHidden" | "toBeEnabled" | "toBeDisabled" | "toBeChecked";

const stateOf = (name: StateName) =>
  defineContextMatcher((subject: Locatable, context, options?: SeeOptions) =>
    delegate({ name, args: [], options, context, subject }, locatorOf(subject), (assertion, wait) => assertion[name](wait))
  );

type TextName = "toContainText" | "toHaveValue";

const textOf = (name: TextName) =>
  defineContextMatcher((subject: Locatable, context, expected: string | RegExp, options?: SeeOptions) =>
    delegate({ name, args: [expected], options, context, subject }, locatorOf(subject), (assertion, wait) =>
      assertion[name](expected, wait)
    )
  );

const toHaveText = defineContextMatcher(
  (subject: Locatable, context, expected: string | RegExp | Matcher<string>, options?: SeeOptions) => {
    const call: Call = { name: "toHaveText", args: [expected], options, context, subject };
    if (!isMatcher(expected)) {
      return delegate(call, locatorOf(subject), (assertion, wait) => assertion.toHaveText(expected, wait));
    }
    const asked = asPlaywright(expected);
    if (!asked) return polled(call, subject, expected);
    // The record names the check that was made, with what it was made of.
    const made: Call = { ...call, args: [asked.expected] };
    context.annotate?.({ name: asked.name });
    return delegate(made, locatorOf(subject), (assertion, wait) => assertion[asked.name](asked.expected, wait));
  }
);

const toHaveCount = defineContextMatcher((subject: Locatable, context, expected: number, options?: SeeOptions) =>
  delegate({ name: "toHaveCount", args: [expected], options, context, subject }, locatorOf(subject), (assertion, wait) =>
    assertion.toHaveCount(expected, wait)
  )
);

type AttributeArgs =
  | [name: string, value?: string | RegExp, options?: SeeOptions]
  | [name: string, options?: SeeOptions];

const isOptions = (value: unknown): value is SeeOptions =>
  typeof value === "object" && value !== null && !(value instanceof RegExp);

const toHaveAttribute = defineContextMatcher<Locatable, AttributeArgs>((subject, context, ...[name, second, third]) => {
  const value = isOptions(second) ? undefined : second;
  const options = isOptions(second) ? second : third;
  const args = value === undefined ? [name] : [name, value];
  return delegate({ name: "toHaveAttribute", args, options, context, subject }, locatorOf(subject), (assertion, wait) =>
    value === undefined
      ? assertion.toHaveAttribute(name, wait)
      : assertion.toHaveAttribute(name, value, wait)
  );
});

type PageName = "toHaveURL" | "toHaveTitle";

const pageTextOf = (name: PageName) =>
  defineContextMatcher((subject: PageSubject, context, expected: string | RegExp, options?: SeeOptions) =>
    delegate({ name, args: [expected], options, context, subject }, pageOf(subject), (assertion, wait) =>
      assertion[name](expected, wait)
    )
  );

/**
 * Playwright's web-first assertions on `ensure(...)`, for a `Locator` or anything `on(...)` bound (`toHaveURL` and
 * `toHaveTitle`: a `Page` or a bound page). Each waits, so `await` it: it then fails at its line. A node declares them
 * with `assertions: { matchers: { ...locatorMatchers } }`.
 *
 * @example
 * await ensure(on(page, OrderPage).status).toHaveText("Ready", { within: "10s" });
 */
export const locatorMatchers: LocatorMatchers = Object.freeze({
  toBeVisible: stateOf("toBeVisible"),
  toBeHidden: stateOf("toBeHidden"),
  toBeEnabled: stateOf("toBeEnabled"),
  toBeDisabled: stateOf("toBeDisabled"),
  toBeChecked: stateOf("toBeChecked"),
  toHaveText,
  toContainText: textOf("toContainText"),
  toHaveValue: textOf("toHaveValue"),
  toHaveCount,
  toHaveAttribute,
  toHaveURL: pageTextOf("toHaveURL"),
  toHaveTitle: pageTextOf("toHaveTitle"),
});
