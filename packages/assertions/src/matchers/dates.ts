import { type MatcherContext } from "../core/context";
import { formatDuration } from "../core/describe";
import { buildFailureBody, buildFailureMessage } from "../core/messages";
import { type AssertionCheckVerdict, refuse, settle } from "../core/verdict";

/**
 * The date matchers: `toBeWithin`, `toBeBefore`, `toBeAfter`, `toBeBetween` and `toBeSameDay`.
 *
 * A date is given as a `Date`, an ISO 8601 string (`2026-01-31`, `2026-01-31T10:00:00Z`,
 * `2026-01-31T10:00:00.250+01:00`) or epoch milliseconds. A string without an offset is read the
 * way `Date.parse` reads it: a date alone as UTC, a date and time as local time. Both the
 * received value and the expected ones are checked, and a value that is not a date fails with
 * or without `.not`.
 */

export type DateMatcherName =
  | "toBeWithin"
  | "toBeBefore"
  | "toBeAfter"
  | "toBeBetween"
  | "toBeSameDay";

/** What the date matchers read as an instant. */
export type DateLike = Date | string | number;

/** The gap `toBeWithin` allows: give exactly one of `ms`, `seconds` and `minutes`. */
export type DateTolerance =
  | { readonly ms: number; readonly seconds?: never; readonly minutes?: never }
  | { readonly seconds: number; readonly ms?: never; readonly minutes?: never }
  | { readonly minutes: number; readonly ms?: never; readonly seconds?: never };

const ISO_8601 =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?(?:Z|[+-](\d{2})(?::?(\d{2}))?)?)?$/;

const isLeapYear = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

const daysInMonth = (year: number, month: number): number =>
  month === 2 ? (isLeapYear(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;

/**
 * Whether the numbers in an ISO 8601 string name a real moment. `Date.parse` rolls a day that
 * does not exist into the next month (`2026-02-30` is 2 March), so the ranges are checked here:
 * month 1 to 12, a day the month has (leap years included), hour 0 to 23, minute and second 0 to
 * 59, and a UTC offset of at most 23:59.
 */
function isRealDate(parts: RegExpExecArray): boolean {
  const [year, month, day, hour, minute, second, offsetHour, offsetMinute] = parts
    .slice(1)
    .map((part) => (part === undefined ? undefined : Number(part)));
  const within = (value: number | undefined, max: number, min = 0): boolean =>
    value === undefined || (value >= min && value <= max);
  return (
    within(month, 12, 1) &&
    within(day, daysInMonth(year as number, month as number), 1) &&
    within(hour, 23) &&
    within(minute, 59) &&
    within(second, 59) &&
    within(offsetHour, 23) &&
    within(offsetMinute, 59)
  );
}

type Instant = { readonly ok: true; readonly ms: number } | { readonly ok: false; readonly why: string };

function toInstant(candidate: unknown): Instant {
  if (candidate instanceof Date) {
    const ms = candidate.getTime();
    return Number.isNaN(ms) ? { ok: false, why: "it is an invalid Date" } : { ok: true, ms };
  }
  if (typeof candidate === "number") {
    return Number.isFinite(candidate) && Math.abs(candidate) <= 8.64e15
      ? { ok: true, ms: candidate }
      : { ok: false, why: "it is not a usable number of milliseconds" };
  }
  if (typeof candidate === "string") {
    const parts = ISO_8601.exec(candidate);
    if (parts === null) {
      return { ok: false, why: "it is not an ISO 8601 date string such as 2026-01-31T10:00:00Z" };
    }
    const ms = isRealDate(parts) ? Date.parse(candidate.replace(",", ".")) : Number.NaN;
    return Number.isNaN(ms)
      ? { ok: false, why: "it is not a real date (the day, month, hour, minute or second is out of range)" }
      : { ok: true, ms };
  }
  return { ok: false, why: "it is not a Date, an ISO 8601 string or epoch milliseconds" };
}

const SUPPORTED = "a Date, an ISO 8601 string or epoch milliseconds";

function subjectInstant(value: unknown, matcher: DateMatcherName): number {
  const instant = toInstant(value);
  if (!instant.ok) {
    refuse(matcher, {
      message: buildFailureMessage(
        matcher,
        `Expected the received value to be ${SUPPORTED}, but ${instant.why}`,
        { actual: value }
      ),
      actual: value,
    });
  }
  return (instant as { ms: number }).ms;
}

function argumentInstant(matcher: DateMatcherName, name: string, argument: unknown): number {
  const instant = toInstant(argument);
  if (!instant.ok) {
    refuse(matcher, {
      message: buildFailureMessage(
        matcher,
        `Expected ${name} to be ${SUPPORTED}, but ${instant.why}`,
        { actual: argument }
      ),
      actual: argument,
    });
  }
  return (instant as { ms: number }).ms;
}

/** An instant as a failure prints it: always the UTC ISO form, so two lines compare by eye. */
const iso = (ms: number): string => new Date(ms).toISOString();

// ---------------------------------------------------------------------------------------------

function toleranceMs(tolerance: DateTolerance): number {
  const given = (["ms", "seconds", "minutes"] as const).filter(
    (unit) => (tolerance as Record<string, unknown> | undefined)?.[unit] !== undefined
  );
  const unit = given[0];
  const amount = unit === undefined ? undefined : (tolerance as Record<string, number>)[unit];
  if (
    given.length !== 1 ||
    unit === undefined ||
    typeof amount !== "number" ||
    !Number.isFinite(amount) ||
    amount < 0
  ) {
    refuse("toBeWithin", {
      message: buildFailureMessage(
        "toBeWithin",
        "Expected the tolerance to be exactly one of { ms }, { seconds } or { minutes }, a number that is not negative",
        { actual: tolerance }
      ),
      actual: tolerance,
    });
  }
  return unit === "ms" ? (amount as number) : (amount as number) * (unit === "seconds" ? 1_000 : 60_000);
}

/**
 * `toBeWithin(expected, { seconds | minutes | ms })`: the received instant is no further from
 * `expected` than the tolerance (inclusive). The failure says by how much it is out.
 */
export function checkToBeWithin(
  actual: unknown,
  expected: DateLike,
  tolerance: DateTolerance
): AssertionCheckVerdict {
  const received = subjectInstant(actual, "toBeWithin");
  const target = argumentInstant("toBeWithin", "the expected date", expected);
  const allowed = toleranceMs(tolerance);

  const distance = Math.abs(received - target);
  const later = received > target;
  return {
    pass: distance <= allowed,
    message: (negated) =>
      buildFailureBody(
        negated
          ? `Expected the received date not to be within ${formatDuration(allowed)} of the expected date, but it is ${formatDuration(distance)} ${later ? "later" : "earlier"}.`
          : `Expected the received date to be within ${formatDuration(allowed)} of the expected date, but it is ${formatDuration(distance - allowed)} ${later ? "later" : "earlier"} than allowed.`,
        {
          expected: iso(target),
          actual: iso(received),
          extra: [
            `Difference: ${formatDuration(distance)}${distance === 0 ? "" : later ? " (received is later)" : " (received is earlier)"}; allowed: ${formatDuration(allowed)}.`,
          ],
        }
      ),
    expected,
    actual,
  };
}

export function assertToBeWithin<T>(
  ctx: MatcherContext<T>,
  expected: DateLike,
  tolerance: DateTolerance
): void {
  settle(ctx, "toBeWithin", () => checkToBeWithin(ctx.value, expected, tolerance));
}

function checkOrder(
  actual: unknown,
  matcher: "toBeBefore" | "toBeAfter",
  expected: DateLike
): AssertionCheckVerdict {
  const received = subjectInstant(actual, matcher);
  const target = argumentInstant(matcher, "the expected date", expected);
  const before = matcher === "toBeBefore";
  const gap = Math.abs(received - target);
  const where = gap === 0 ? "it is the same instant" : `it is ${formatDuration(gap)} ${received > target ? "later" : "earlier"}`;
  const word = before ? "before" : "after";
  return {
    pass: before ? received < target : received > target,
    message: (negated) =>
      buildFailureBody(
        negated
          ? `Expected the received date not to be ${word} the expected date, but ${where}.`
          : `Expected the received date to be ${word} the expected date, but ${where}.`,
        { expected: iso(target), actual: iso(received) }
      ),
    expected,
    actual,
  };
}

/** `toBeBefore(expected)`: strictly earlier. The failure says how much later it is. */
export function checkToBeBefore(actual: unknown, expected: DateLike): AssertionCheckVerdict {
  return checkOrder(actual, "toBeBefore", expected);
}

/** `toBeAfter(expected)`: strictly later. The failure says how much earlier it is. */
export function checkToBeAfter(actual: unknown, expected: DateLike): AssertionCheckVerdict {
  return checkOrder(actual, "toBeAfter", expected);
}

export function assertToBeBefore<T>(ctx: MatcherContext<T>, expected: DateLike): void {
  settle(ctx, "toBeBefore", () => checkToBeBefore(ctx.value, expected));
}

export function assertToBeAfter<T>(ctx: MatcherContext<T>, expected: DateLike): void {
  settle(ctx, "toBeAfter", () => checkToBeAfter(ctx.value, expected));
}

/** `toBeBetween(start, end)`: at or after `start` and at or before `end`. */
export function checkToBeBetween(actual: unknown, start: DateLike, end: DateLike): AssertionCheckVerdict {
  const received = subjectInstant(actual, "toBeBetween");
  const from = argumentInstant("toBeBetween", "the start", start);
  const to = argumentInstant("toBeBetween", "the end", end);
  if (from > to) {
    refuse("toBeBetween", {
      message: buildFailureMessage("toBeBetween", "Expected the start not to be after the end", {
        expected: iso(from),
        actual: iso(to),
        actualLabel: "End",
      }),
    });
  }

  return {
    pass: received >= from && received <= to,
    message: (negated) => {
      const where = negated
        ? `it is ${formatDuration(received - from)} after the start and ${formatDuration(to - received)} before the end`
        : received < from
          ? `it is ${formatDuration(from - received)} before the start`
          : `it is ${formatDuration(received - to)} after the end`;
      return buildFailureBody(
        negated
          ? `Expected the received date not to be between the start and the end (both inclusive), but ${where}.`
          : `Expected the received date to be between the start and the end (both inclusive), but ${where}.`,
        { expected: [iso(from), iso(to)], actual: iso(received) }
      );
    },
    expected: [start, end],
    actual,
  };
}

export function assertToBeBetween<T>(
  ctx: MatcherContext<T>,
  start: DateLike,
  end: DateLike
): void {
  settle(ctx, "toBeBetween", () => checkToBeBetween(ctx.value, start, end));
}

// ---------------------------------------------------------------------------------------------

interface Day {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

function dayIn(ms: number, timeZone: string): Day {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(new Date(ms));
  const read = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  return { year: read("year"), month: read("month"), day: read("day") };
}

const label = ({ year, month, day }: Day): string =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

// `Date.UTC(year, ...)` reads years 0 to 99 as 1900 to 1999, so set the year on its own.
const dayNumber = ({ year, month, day }: Day): number =>
  new Date(0).setUTCFullYear(year, month - 1, day) / 86_400_000;

/**
 * `toBeSameDay(expected, timeZone?)`: both instants fall on the same calendar day in `timeZone`
 * (an IANA name such as `Europe/Dublin`; UTC when omitted, so the result does not depend on
 * the machine the test runs on). The failure names both days.
 */
export function checkToBeSameDay(actual: unknown, expected: DateLike, timeZone = "UTC"): AssertionCheckVerdict {
  const received = subjectInstant(actual, "toBeSameDay");
  const target = argumentInstant("toBeSameDay", "the expected date", expected);

  let receivedDay: Day;
  let targetDay: Day;
  try {
    receivedDay = dayIn(received, timeZone);
    targetDay = dayIn(target, timeZone);
  } catch {
    refuse("toBeSameDay", {
      message: buildFailureMessage(
        "toBeSameDay",
        "Expected the time zone to be an IANA name such as UTC or Europe/Dublin",
        { actual: timeZone }
      ),
      actual: timeZone,
    });
  }

  const apart = dayNumber(receivedDay) - dayNumber(targetDay);
  const detail = `Received falls on ${label(receivedDay)} and expected on ${label(targetDay)} in ${timeZone}`;
  return {
    pass: apart === 0,
    message: (negated) =>
      buildFailureBody(
        negated
          ? `Expected the received date not to be on the same day as the expected date in ${timeZone}, but both are on ${label(receivedDay)}.`
          : `Expected the received date to be on the same day as the expected date in ${timeZone}, but it is ${Math.abs(apart)} ${Math.abs(apart) === 1 ? "day" : "days"} ${apart > 0 ? "later" : "earlier"}.`,
        {
          expected: iso(target),
          actual: iso(received),
          extra: negated ? [] : [`${detail}.`],
        }
      ),
    expected,
    actual,
  };
}

export function assertToBeSameDay<T>(
  ctx: MatcherContext<T>,
  expected: DateLike,
  timeZone = "UTC"
): void {
  settle(ctx, "toBeSameDay", () => checkToBeSameDay(ctx.value, expected, timeZone));
}
