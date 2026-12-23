/* eslint-disable @typescript-eslint/no-explicit-any -- what comes back is looked into member by member */
import { describe, expect, it } from "vitest";

import { decodeRunValue, encodeRunValue } from "./run-data";

const roundTrip = (value: unknown): any => decodeRunValue(encodeRunValue(value).data);

describe("a run fixture's value on the channel", () => {
  it("keeps what JSON would lose: dates, bigint, undefined, holes, NaN, negative zero", () => {
    const sparse = [1, 2, 3];
    delete sparse[1];
    const value = roundTrip({ at: new Date(0), ticket: 10n ** 30n, none: undefined, sparse, nan: Number.NaN, zero: -0 });
    expect(value.at).toEqual(new Date(0));
    expect(value.ticket).toBe(10n ** 30n);
    expect("none" in value).toBe(true);
    expect(1 in value.sparse).toBe(false);
    expect(Number.isNaN(value.nan)).toBe(true);
    expect(Object.is(value.zero, -0)).toBe(true);
  });

  it("gives bytes a buffer of their own, so nothing else of the message or of a pool comes with them", () => {
    const pooled = Buffer.from("not-part-of-the-value");
    const bytes = new Uint8Array(pooled.buffer, pooled.byteOffset, 3);
    const value = roundTrip({ bytes, again: [bytes] });
    expect(Object.getPrototypeOf(value.bytes)).toBe(Uint8Array.prototype);
    expect([...value.bytes]).toEqual([...bytes]);
    expect(value.bytes.buffer.byteLength).toBe(3);
    expect(value.again[0]).toBe(value.bytes);
  });

  it("keeps a member called __proto__ a member", () => {
    const value = roundTrip(JSON.parse('{ "__proto__": { "bytes": 1 } }'));
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(Object.keys(value)).toEqual(["__proto__"]);
  });

  it("says how large the value is once encoded", () => {
    expect(encodeRunValue("x".repeat(1000)).bytes).toBeGreaterThanOrEqual(1000);
  });
});
