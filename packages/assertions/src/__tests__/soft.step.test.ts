import { describe, expect, it } from "vitest";

// The real executor, imported from source on purpose: this test pins the contract between the
// executor's step scope and the assertions package, which meet only at a key on globalThis.
import { runInStepScope } from "../../../executor/src/step-scope";
import { EnsureAggregateError, EnsureError, ensure } from "../index";

async function failureOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the step to fail");
}

describe("ensure.soft in a step", () => {
  it("collects, runs on, and fails the step at its end listing every failure in order", async () => {
    const reached: string[] = [];
    const error = await failureOf(() =>
      runInStepScope(() => {
        ensure.soft(1, { label: "issues" }).toBe(2);
        reached.push("second check");
        ensure.soft("a", { label: "name" }).toBe("b");
        ensure.soft(3).toBe(3);
        reached.push("end of handler");
      })
    );
    expect(reached).toEqual(["second check", "end of handler"]);
    expect(error).toBeInstanceOf(EnsureAggregateError);
    const failures = (error as EnsureAggregateError).failures;
    expect(failures.map((failure) => failure.label)).toEqual([
      "issues",
      "name",
    ]);
    expect(failures.map((failure) => failure.index)).toEqual([0, 1]);
    expect((error as Error).message.startsWith("2 assertions failed")).toBe(
      true
    );
  });

  it("passes the step when every soft check passes", async () => {
    await expect(
      runInStepScope(() => {
        ensure.soft(1).toBe(1);
        return "ok";
      })
    ).resolves.toBe("ok");
  });

  it("works in an async handler, across awaits", async () => {
    const error = await failureOf(() =>
      runInStepScope(async () => {
        ensure.soft(1, { label: "before" }).toBe(2);
        await new Promise((resolve) => setTimeout(resolve, 2));
        ensure.soft(2, { label: "after" }).toBe(3);
      })
    );
    expect(
      (error as EnsureAggregateError).failures.map((failure) => failure.label)
    ).toEqual(["before", "after"]);
  });

  it("keeps plain ensure hard in a step: the first failure throws at once, with no aggregate", async () => {
    const reached: string[] = [];
    const error = await failureOf(() =>
      runInStepScope(() => {
        ensure(1).toBe(2);
        reached.push("unreachable");
      })
    );
    expect(error).toBeInstanceOf(EnsureError);
    expect(reached).toEqual([]);
  });

  it("lists a hard failure after the soft ones when the handler throws it", async () => {
    const error = await failureOf(() =>
      runInStepScope(() => {
        ensure.soft(1, { label: "soft" }).toBe(2);
        ensure(2, { label: "hard" }).toBe(3);
      })
    );
    expect(error).toBeInstanceOf(EnsureAggregateError);
    const failures = (error as EnsureAggregateError).failures;
    expect(failures.map((failure) => failure.label)).toEqual(["soft", "hard"]);
    expect(failures.map((failure) => failure.kind)).toEqual([
      "assertion",
      "assertion",
    ]);
  });

  it("lists a precondition error (not an assertion) last, with the soft failures before it", async () => {
    const precondition = new Error("HTTP 500: precondition failed");
    const error = await failureOf(() =>
      runInStepScope(() => {
        ensure.soft(1, { label: "soft" }).toBe(2);
        throw precondition;
      })
    );
    const aggregate = error as EnsureAggregateError;
    expect(aggregate).toBeInstanceOf(EnsureAggregateError);
    expect(aggregate.failures.map((failure) => failure.kind)).toEqual([
      "assertion",
      "error",
    ]);
    expect(aggregate.failures[1]?.error).toBe(precondition);
    expect((aggregate as { cause?: unknown }).cause).toBe(precondition);
  });

  it("a handler error with no soft failures is left exactly as thrown", async () => {
    const boom = new Error("plain failure");
    const error = await failureOf(() =>
      runInStepScope(() => {
        ensure.soft(1).toBe(1);
        throw boom;
      })
    );
    expect(error).toBe(boom);
  });

  it("inside an ensure.all block, soft checks belong to the block, which throws at its own end", async () => {
    const seen: unknown[] = [];
    await runInStepScope(() => {
      try {
        ensure.all(() => {
          ensure.soft(1, { label: "inside" }).toBe(2);
        });
      } catch (blockError) {
        seen.push(blockError);
      }
      // the handler caught the block's error, and the step has nothing of its own to report
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeInstanceOf(EnsureAggregateError);
  });

  it("an ensure.all block's error, left uncaught, fails the step as a plain error (no double listing)", async () => {
    const error = await failureOf(() =>
      runInStepScope(() => {
        ensure.soft(1, { label: "step-level" }).toBe(2);
        ensure.all(() => {
          ensure(1, { label: "block" }).toBe(3);
        });
      })
    );
    const aggregate = error as EnsureAggregateError;
    expect(aggregate).toBeInstanceOf(EnsureAggregateError);
    // the step lists its own soft failure, then the block's aggregated failure as the thrown error
    expect(
      aggregate.failures.map((failure) => failure.label ?? failure.kind)
    ).toEqual(["step-level", "block"]);
  });

  it("each step gets its own collection", async () => {
    const first = failureOf(() =>
      runInStepScope(async () => {
        await new Promise((resolve) => setTimeout(resolve, 4));
        ensure.soft(1, { label: "first" }).toBe(2);
      })
    );
    const second = failureOf(() =>
      runInStepScope(async () => {
        ensure.soft(1, { label: "second" }).toBe(2);
      })
    );
    const [a, b] = (await Promise.all([
      first,
      second,
    ])) as EnsureAggregateError[];
    expect(a?.failures.map((failure) => failure.label)).toEqual(["first"]);
    expect(b?.failures.map((failure) => failure.label)).toEqual(["second"]);
  });

  it("a readable soft chain's .value after a failed check throws the failure, listed once", async () => {
    const reached: string[] = [];
    const error = await failureOf(() =>
      runInStepScope(() => {
        const maybe = undefined as { id: number } | undefined;
        const id = ensure.soft.readable(maybe).toBeDefined().value.id;
        reached.push(String(id));
      })
    );
    expect(reached).toEqual([]);
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(
      (error as EnsureAggregateError).failures.map((failure) => failure.matcher)
    ).toEqual(["toBeDefined"]);
  });

  it("outside a step the same call is hard", async () => {
    expect(() => ensure.soft(1).toBe(2)).toThrow(EnsureError);
  });
});
