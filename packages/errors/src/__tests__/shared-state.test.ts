import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { isDiagnosticError } from "../diagnostic-error";
import { sharedState } from "../shared-state";

const NAME = "@autometa/test-owner/thing";
const TABLE = Symbol.for("@autometa/seams");

type Table = Map<string, { version: number; owner: string; value: unknown }>;

const table = (): Table => (globalThis as unknown as Record<symbol, Table | undefined>)[TABLE] ?? new Map();

const require = createRequire(fileURLToPath(import.meta.url));

/** A copy of the package that is not this one and not the other copies: what a second install of it loads. */
const copyOfPackage = (): typeof import("../index") => {
  const path = require.resolve("../../dist/index.cjs");
  delete require.cache[path];
  const copy = require(path) as typeof import("../index");
  delete require.cache[path];
  return copy;
};

const refusal = (run: () => unknown): { code: string; exitCode: number | undefined; message: string; docs: string } => {
  try {
    run();
  } catch (error) {
    expect(isDiagnosticError(error)).toBe(true);
    const { code, exitCode, message, docs } = error as { code: string; exitCode?: number; message: string; docs: string };
    return { code, exitCode, message, docs };
  }
  throw new Error("expected AM1021");
};

afterEach(() => {
  table().delete(NAME);
});

describe("sharedState", () => {
  it("keeps every package's state in one table under one registered symbol", () => {
    const state = sharedState<{ n: number }>(NAME, 1, "@autometa/test-owner");
    const created = state.getOrCreate(() => ({ n: 1 }));
    expect(table().get(NAME)).toEqual({ version: 1, owner: "@autometa/test-owner", value: created });
    expect(table()).toBe((globalThis as unknown as Record<symbol, unknown>)[TABLE]);
  });

  it("shares one registry between an ES module copy and CommonJS copies", () => {
    const second = copyOfPackage();
    const third = copyOfPackage();
    expect(second.sharedState).not.toBe(sharedState);
    const created = sharedState<{ n: number }>(NAME, 1, "@autometa/test-owner").getOrCreate(() => ({ n: 1 }));
    expect(second.sharedState<{ n: number }>(NAME, 1, "@autometa/test-owner").read()).toBe(created);
    // A third copy that did not create it, and a reader in another package at the same version.
    expect(third.sharedState<{ n: number }>(NAME, 1, "@autometa/test-reader").read()).toBe(created);
    expect(third.sharedState<{ n: number }>(NAME, 1, "@autometa/test-reader").getOrCreate(() => ({ n: 2 }))).toBe(created);
  });

  it("reads undefined when nothing keeps the state, and does not create it", () => {
    expect(sharedState(NAME, 1, "@autometa/test-reader").read()).toBeUndefined();
    expect(table().has(NAME)).toBe(false);
  });

  it("sets and clears the value", () => {
    const state = sharedState<string>(NAME, 1, "@autometa/test-owner");
    state.set("a");
    expect(state.read()).toBe("a");
    state.set("b");
    expect(state.read()).toBe("b");
    state.clear();
    expect(state.read()).toBeUndefined();
    expect(table().has(NAME)).toBe(false);
    expect(() => state.clear()).not.toThrow();
  });

  it("keeps the package that made the state as its owner when another package at the same version sets it", () => {
    sharedState<string>(NAME, 1, "@autometa/test-owner").set("a");
    sharedState<string>(NAME, 1, "@autometa/test-reader").set("b");
    expect(table().get(NAME)).toEqual({ version: 1, owner: "@autometa/test-owner", value: "b" });
  });

  describe("AM1021, when two packages disagree about the shape", () => {
    const message =
      `Two Autometa packages in this process disagree about "${NAME}": @autometa/test-owner keeps version 2 of it ` +
      `and @autometa/test-reader expects version 1. Install releases that were published together: run ` +
      `"pnpm why @autometa/test-owner" (or "npm ls @autometa/test-owner") to see what brings each, then update or dedupe.`;

    it("refuses an older reader, with exit code 3", () => {
      const kept = sharedState<{ n: number }>(NAME, 2, "@autometa/test-owner").getOrCreate(() => ({ n: 1 }));
      const error = refusal(() => sharedState(NAME, 1, "@autometa/test-reader").read());
      expect(error.code).toBe("AM1021");
      expect(error.exitCode).toBe(3);
      expect(error.message).toBe(`AM1021: ${message}`);
      expect(error.docs).toBe("https://bendat.github.io/autometa/docs/reference/error-codes#am1021");
      expect(table().get(NAME)?.value).toBe(kept);
    });

    it("refuses a second writer that asks for another version", () => {
      const kept = sharedState<{ n: number }>(NAME, 2, "@autometa/test-owner").getOrCreate(() => ({ n: 1 }));
      const error = refusal(() => sharedState(NAME, 1, "@autometa/test-reader").getOrCreate(() => ({ n: 9 })));
      expect(error).toMatchObject({ code: "AM1021", exitCode: 3 });
      expect(table().get(NAME)).toEqual({ version: 2, owner: "@autometa/test-owner", value: kept });
    });

    it("refuses an installer that sets another version", () => {
      sharedState<string>(NAME, 2, "@autometa/test-owner").set("kept");
      expect(refusal(() => sharedState<string>(NAME, 1, "@autometa/test-reader").set("other"))).toMatchObject({
        code: "AM1021",
        exitCode: 3,
      });
      expect(table().get(NAME)).toEqual({ version: 2, owner: "@autometa/test-owner", value: "kept" });
    });

    it("refuses to clear what another version keeps", () => {
      sharedState<string>(NAME, 2, "@autometa/test-owner").set("kept");
      expect(refusal(() => sharedState<string>(NAME, 1, "@autometa/test-reader").clear())).toMatchObject({ code: "AM1021" });
      expect(table().get(NAME)?.value).toBe("kept");
    });

    it("is the same refusal when a second copy of the package finds it", () => {
      sharedState<string>(NAME, 2, "@autometa/test-owner").set("kept");
      const second = copyOfPackage();
      let thrown: unknown;
      try {
        second.sharedState(NAME, 1, "@autometa/test-reader").read();
      } catch (error) {
        thrown = error;
      }
      expect(second.isDiagnosticError(thrown)).toBe(true);
      expect(isDiagnosticError(thrown)).toBe(true);
      expect((thrown as Error).message).toBe(`AM1021: ${message}`);
    });

    it("names the package in the state's name when the name does not start with the keeper's", () => {
      sharedState<string>("@autometa/suite-tree/registry", 2, "@autometa/suite-tree").set("kept");
      try {
        const error = refusal(() => sharedState("@autometa/suite-tree/registry", 1, "@autometa/project").read());
        expect(error.message).toContain('run "pnpm why @autometa/suite-tree"');
        expect(error.message).toContain("@autometa/suite-tree keeps version 2 of it and @autometa/project expects version 1");
      } finally {
        table().delete("@autometa/suite-tree/registry");
      }
    });
  });
});

/**
 * A state of process lifetime (U1): held on the `node:os` module, which every sandbox of a process shares, so a Jest worker's
 * second test file finds what its first left, though `globalThis` (the table of the other states) is new to each file.
 */
describe("sharedState with lifetime: process", () => {
  const PROCESS_NAME = "@autometa/test-owner/lasting";
  const options = { lifetime: "process" } as const;
  const lasting = (version = 1, owner = "@autometa/test-owner") => sharedState<{ n: number }>(PROCESS_NAME, version, owner, options);

  afterEach(() => {
    lasting().clear();
  });

  it("is not in the table on globalThis", () => {
    lasting().getOrCreate(() => ({ n: 1 }));
    expect(table().has(PROCESS_NAME)).toBe(false);
  });

  it("is kept across a fresh globalThis, as Jest's second test file in a worker has one", () => {
    const created = lasting().getOrCreate(() => ({ n: 1 }));
    const holder = globalThis as unknown as Record<symbol, Table | undefined>;
    const before = holder[TABLE];
    holder[TABLE] = new Map();
    try {
      expect(lasting().read()).toBe(created);
      sharedState<{ n: number }>(NAME, 1, "@autometa/test-owner").set({ n: 5 });
      expect(table().has(NAME)).toBe(true);
    } finally {
      holder[TABLE] = before;
    }
    // The ordinary kind did not survive the fresh table: that is the difference.
    holder[TABLE] = new Map();
    try {
      expect(sharedState(NAME, 1, "@autometa/test-owner").read()).toBeUndefined();
    } finally {
      holder[TABLE] = before;
    }
  });

  it("is shared by two copies of the package at the same version", () => {
    const second = copyOfPackage();
    const created = lasting().getOrCreate(() => ({ n: 1 }));
    const seen = second.sharedState<{ n: number }>(PROCESS_NAME, 1, "@autometa/test-reader", options);
    expect(seen.read()).toBe(created);
    expect(seen.getOrCreate(() => ({ n: 2 }))).toBe(created);
  });

  it("refuses another version with AM1021, as every state does, and leaves the value as it was", () => {
    const created = lasting(2).getOrCreate(() => ({ n: 1 }));
    const error = refusal(() => lasting(1, "@autometa/test-reader").read());
    expect(error).toMatchObject({ code: "AM1021", exitCode: 3 });
    expect(error.message).toContain(`"${PROCESS_NAME}"`);
    expect(error.message).toContain("keeps version 2 of it");
    expect(refusal(() => lasting(1, "@autometa/test-reader").getOrCreate(() => ({ n: 9 })))).toMatchObject({ code: "AM1021" });
    expect(refusal(() => lasting(1, "@autometa/test-reader").clear())).toMatchObject({ code: "AM1021" });
    expect(lasting(2).read()).toBe(created);
    lasting(2).clear();
  });

  it("is another table than the default lifetime's: the same name under the other lifetime is a state of its own", () => {
    lasting().getOrCreate(() => ({ n: 1 }));
    // The same name asked for with the default lifetime is another table: nothing is kept there.
    expect(sharedState(PROCESS_NAME, 1, "@autometa/test-owner").read()).toBeUndefined();
  });
});
