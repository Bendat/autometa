import { describe, expect, it } from "vitest";

import { ensure } from "../index";
import { failureOf, plain } from "./helpers/failure";

const noon = "2026-01-01T12:00:00Z";
const at = (offsetSeconds: number): string =>
  new Date(Date.parse(noon) + offsetSeconds * 1000).toISOString();

describe("what the date matchers accept", () => {
  it("reads Dates, ISO 8601 strings and epoch milliseconds, for the subject and the expected value", () => {
    ensure(new Date(noon)).toBeWithin(noon, { ms: 0 });
    ensure(noon).toBeWithin(new Date(noon), { ms: 0 });
    ensure(Date.parse(noon)).toBeWithin(noon, { ms: 0 });
    ensure("2026-01-01").toBeBefore("2026-01-01T00:00:01Z");
    ensure("2026-01-01T12:00:00.250+01:00").toBeBefore("2026-01-01T12:00:00Z");
    ensure("2026-01-01T12:00").toBeWithin(new Date("2026-01-01T12:00"), { ms: 0 });
  });

  it("rejects a string that is not ISO 8601, an invalid Date and a value of another type, with or without .not", () => {
    expect(plain(failureOf(() => ensure("yesterday").toBeBefore(noon)).message)).toContain(
      "Expected the received value to be a Date, an ISO 8601 string or epoch milliseconds, but it is not an ISO 8601 date string"
    );
    expect(() => ensure("Jan 1 2026").toBeBefore(noon)).toThrow("not an ISO 8601 date string");
    expect(() => ensure(new Date("nope")).toBeBefore(noon)).toThrow("it is an invalid Date");
    expect(() => ensure(Number.NaN).not.toBeBefore(noon)).toThrow("not a usable number of milliseconds");
    expect(() => ensure(undefined as unknown).not.toBeAfter(noon)).toThrow("Expected the received value to be");
    expect(() => ensure(noon).toBeBefore("tomorrow")).toThrow("Expected the expected date to be");
  });
});

describe("toBeWithin", () => {
  it("passes inside the tolerance, inclusive, in any of the three units", () => {
    ensure(at(5)).toBeWithin(noon, { seconds: 5 });
    ensure(at(-5)).toBeWithin(noon, { seconds: 5 });
    ensure(at(90)).toBeWithin(noon, { minutes: 2 });
    ensure(new Date(Date.parse(noon) + 250)).toBeWithin(noon, { ms: 250 });
  });

  it("says by how much the received date is out", () => {
    const message = plain(
      failureOf(() => ensure("2026-01-01T12:02:18Z").toBeWithin(noon, { seconds: 5 })).message
    );
    expect(message).toContain(
      "Expected the received date to be within 5s of the expected date, but it is 2m 13s later than allowed."
    );
    expect(message).toContain('Expected: "2026-01-01T12:00:00.000Z"');
    expect(message).toContain('Received: "2026-01-01T12:02:18.000Z"');
    expect(message).toContain("Difference: 2m 18s (received is later); allowed: 5s.");
    expect(plain(failureOf(() => ensure(at(-100)).toBeWithin(noon, { minutes: 1 })).message)).toContain(
      "but it is 40s earlier than allowed."
    );
  });

  it("works with .not", () => {
    ensure(at(60)).not.toBeWithin(noon, { seconds: 5 });
    expect(plain(failureOf(() => ensure(at(2)).not.toBeWithin(noon, { seconds: 5 })).message)).toContain(
      "not to be within 5s of the expected date, but it is 2s later."
    );
  });

  it("needs exactly one non-negative tolerance", () => {
    expect(() => ensure(noon).toBeWithin(noon, {} as never)).toThrow("exactly one of { ms }, { seconds } or { minutes }");
    expect(() => ensure(noon).toBeWithin(noon, { ms: 1, seconds: 1 } as never)).toThrow("exactly one of");
    expect(() => ensure(noon).toBeWithin(noon, { seconds: -1 })).toThrow("not negative");
  });
});

describe("toBeBefore and toBeAfter", () => {
  it("are strict", () => {
    ensure(at(-1)).toBeBefore(noon);
    ensure(at(1)).toBeAfter(noon);
    expect(() => ensure(noon).toBeBefore(noon)).toThrow("but it is the same instant.");
    expect(() => ensure(noon).toBeAfter(noon)).toThrow("but it is the same instant.");
  });

  it("say how much later or earlier the received date is", () => {
    expect(plain(failureOf(() => ensure(at(3)).toBeBefore(noon)).message)).toContain(
      "Expected the received date to be before the expected date, but it is 3s later."
    );
    expect(plain(failureOf(() => ensure(at(-3723)).toBeAfter(noon)).message)).toContain(
      "to be after the expected date, but it is 1h 2m 3s earlier."
    );
  });

  it("work with .not", () => {
    ensure(at(3)).not.toBeBefore(noon);
    ensure(noon).not.toBeAfter(noon);
    expect(plain(failureOf(() => ensure(at(-3)).not.toBeBefore(noon)).message)).toContain(
      "not to be before the expected date, but it is 3s earlier."
    );
  });
});

describe("toBeBetween", () => {
  it("includes both ends", () => {
    ensure(at(10)).toBeBetween(at(10), at(20));
    ensure(at(20)).toBeBetween(at(10), at(20));
    ensure(at(15)).toBeBetween(at(10), at(20));
  });

  it("says which end it is outside of, and by how much", () => {
    const before = plain(failureOf(() => ensure(at(3)).toBeBetween(at(5), at(600))).message);
    expect(before).toContain("but it is 2s before the start.");
    expect(before).toContain('Expected: ["2026-01-01T12:00:05.000Z", "2026-01-01T12:10:00.000Z"]');
    expect(plain(failureOf(() => ensure(at(610)).toBeBetween(at(5), at(600))).message)).toContain(
      "but it is 10s after the end."
    );
  });

  it("works with .not, and rejects a start after the end", () => {
    ensure(at(30)).not.toBeBetween(at(5), at(20));
    expect(plain(failureOf(() => ensure(at(10)).not.toBeBetween(at(5), at(20))).message)).toContain(
      "it is 5s after the start and 10s before the end"
    );
    expect(() => ensure(at(1)).toBeBetween(at(20), at(5))).toThrow("start not to be after the end");
  });
});

describe("toBeSameDay", () => {
  it("compares calendar days in UTC by default", () => {
    ensure("2026-01-01T00:00:00Z").toBeSameDay("2026-01-01T23:59:59Z");
    expect(() => ensure("2026-01-02T00:30:00Z").toBeSameDay("2026-01-01T23:30:00Z")).toThrow();
  });

  it("compares in the given time zone", () => {
    // 23:30 UTC on the 1st is 08:30 on the 2nd in Tokyo.
    ensure("2026-01-02T00:30:00Z").toBeSameDay("2026-01-01T23:30:00Z", "Asia/Tokyo");
    expect(() => ensure("2026-01-01T12:00:00Z").toBeSameDay("2026-01-01T20:00:00Z", "Asia/Tokyo")).toThrow();
    ensure("2026-07-01T23:30:00Z").toBeSameDay("2026-07-01T00:00:00Z", "UTC");
  });

  it("names both days", () => {
    const message = plain(
      failureOf(() => ensure("2026-01-03T10:00:00Z").toBeSameDay("2026-01-01T10:00:00Z")).message
    );
    expect(message).toContain("but it is 2 days later.");
    expect(message).toContain("Received falls on 2026-01-03 and expected on 2026-01-01 in UTC.");
    expect(plain(failureOf(() => ensure("2026-01-02T00:30:00Z").toBeSameDay("2026-01-01T23:30:00Z")).message)).toContain(
      "but it is 1 day later."
    );
  });

  it("works with .not, and rejects an unknown time zone", () => {
    ensure("2026-01-03T10:00:00Z").not.toBeSameDay("2026-01-01T10:00:00Z");
    expect(() => ensure("2026-01-01T10:00:00Z").not.toBeSameDay("2026-01-01T11:00:00Z")).toThrow(
      "but both are on 2026-01-01."
    );
    expect(() => ensure(noon).toBeSameDay(noon, "Mars/Olympus")).toThrow("Expected the time zone to be an IANA name");
  });
});

describe("impossible calendar dates", () => {
  it.each([
    "2026-02-30",
    "2026-02-29",
    "2026-04-31",
    "2026-13-01",
    "2026-00-10",
    "2026-01-00",
    "2026-01-32",
    "2026-01-01T24:00:00Z",
    "2026-01-01T12:60:00Z",
    "2026-01-01T12:00:60Z",
    "2026-01-01T25:00",
    "2026-01-01T12:00:00+24:00",
    "2026-01-01T12:00:00+05:60",
  ])("%s is not a date, as received or as expected", (text) => {
    expect(() => ensure(text).toBeWithin("2026-03-02", { ms: 0 })).toThrow(
      "Expected the received value to be a Date, an ISO 8601 string or epoch milliseconds, but it is not a real date"
    );
    expect(() => ensure("2026-03-02").toBeBefore(text)).toThrow("Expected the expected date to be");
    expect(() => ensure(text).not.toBeAfter("2026-03-02")).toThrow("it is not a real date");
  });

  it("does not let 2026-02-30 stand in for March", () => {
    expect(() => ensure("2026-02-30").toBeWithin("2026-03-02", { ms: 0 })).toThrow();
  });

  it("accepts the real edges: leap days, 30 and 31 day months, end of day", () => {
    ensure("2028-02-29").toBeBefore("2028-03-01");
    ensure("2000-02-29").toBeBefore("2000-03-01");
    ensure("2026-04-30").toBeBefore("2026-05-01");
    ensure("2026-12-31T23:59:59.999Z").toBeBefore("2027-01-01");
    ensure("2026-01-01T00:00:00+14:00").toBeBefore("2026-01-01");
    ensure("2026-01-01T12:00:00,5Z").toBeAfter("2026-01-01T12:00:00Z");
  });

  it("rejects a leap day in a year that has none", () => {
    expect(() => ensure("1900-02-29").toBeBefore("2026-01-01")).toThrow("not a real date");
    expect(() => ensure("2100-02-29").toBeBefore("2200-01-01")).toThrow("not a real date");
  });
});

describe("years below 100", () => {
  it("are not read as 19xx", () => {
    expect(() => ensure("0001-01-01").toBeSameDay("1901-01-01")).toThrow("but it is");
    expect(() => ensure("0099-12-31").toBeSameDay("1999-12-31")).toThrow("but it is");
    ensure("0001-01-01").toBeSameDay("0001-01-01T23:59:59Z");
    ensure("0001-01-01").toBeBefore("1901-01-01");
    expect(() => ensure("0001-01-01").toBeWithin("1901-01-01", { minutes: 1 })).toThrow("earlier than allowed");
  });

  it("report the days apart correctly", () => {
    const message = plain(failureOf(() => ensure("0050-03-01").toBeSameDay("0050-03-03")).message);
    expect(message).toContain("2 days earlier");
    expect(message).toContain("falls on 0050-03-01 and expected on 0050-03-03");
  });

  it("keep leap-day validation honest for years below 100", () => {
    ensure("0004-02-29").toBeBefore("0004-03-01");
    expect(() => ensure("0001-02-29").toBeBefore("0004-03-01")).toThrow("not a real date");
  });
});
