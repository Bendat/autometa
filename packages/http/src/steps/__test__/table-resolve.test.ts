import { defineParameterType } from "@autometa/suite-tree";
import { describe, expect, it } from "vitest";

import { parseStepTable } from "../tables";

/* A mapped table's column type with `resolve` is not called once its step ended. */

const later = (milliseconds: number) => new Promise<void>((done) => setTimeout(done, milliseconds));

const member = (transformer: (text: string) => unknown, resolve: (text: string, world: any) => unknown) =>
  defineParameterType({ name: "member", regexp: /[A-Z]\w+/, transformer: transformer as (text: string) => string, resolve });

describe("a table read whose step ended", () => {
  // A mapped step has no timeout of its own, so the read is given a world whose signal the test aborts.
  const read = (types: Record<string, unknown>[], signal: AbortSignal) =>
    parseStepTable([["who", "Johnny"]], {
      stepLabel: "an order is placed",
      config: { types: { who: "member" } },
      parameterTypes: types as never,
      world: { signal },
    }) as unknown;

  it("calls no resolve once the step ended while the transformer was still running", async () => {
    const calls: string[] = [];
    const ended = new AbortController();
    const slow = member(
      async (name) => (await later(20), name),
      (name) => calls.push(name)
    );
    const result = Promise.resolve(read([slow as never], ended.signal));
    ended.abort();

    await expect(result).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it("calls no resolve when the step had ended before the table was read", async () => {
    const calls: string[] = [];
    const ended = new AbortController();
    ended.abort();
    const type = member((name) => name, (name) => calls.push(name));

    await expect((async () => read([type as never], ended.signal))()).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});
