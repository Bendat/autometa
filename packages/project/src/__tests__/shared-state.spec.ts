import { afterEach, describe, expect, it } from "vitest";

import { exitCodeOfDiagnostics } from "../diagnostics";
import { guardIntrospection, isIntrospecting } from "../introspect-guard";
import { readTreeRegistry, resetTreeRegistry } from "../tree";

/**
 * D-114: state that copies of a package share goes through `sharedState`, and a reader that expects another
 * shape than the one kept is AM1021, with exit code 3, at the call that found it.
 */
type Table = Map<string, { version: number; owner: string; value: unknown }>;

const SEAMS = Symbol.for("@autometa/seams");
const table = (): Table => {
  const holder = globalThis as unknown as Record<symbol, Table | undefined>;
  return (holder[SEAMS] ??= new Map());
};

const keep = (name: string, version: number, owner: string, value: unknown): void => {
  table().set(name, { version, owner, value });
};

const refusal = (run: () => unknown): { code?: string; exitCode?: number; message: string } => {
  try {
    run();
  } catch (error) {
    return error as { code?: string; exitCode?: number; message: string };
  }
  throw new Error("expected AM1021");
};

afterEach(() => {
  for (const name of ["@autometa/suite-tree/registry", "@autometa/project/introspection", "@autometa/events/bus"]) {
    table().delete(name);
  }
});

describe("the suite tree's registry, kept at another version", () => {
  const registry = { nodes: new Map(), registrations: [] };

  it("reads the registry the suite tree keeps, at the version this package expects", () => {
    keep("@autometa/suite-tree/registry", 2, "@autometa/suite-tree", registry);
    expect(readTreeRegistry()).toBe(registry);
  });

  it("reads nothing when no suite tree ran in this process", () => {
    expect(readTreeRegistry()).toBeUndefined();
    expect(() => resetTreeRegistry()).not.toThrow();
  });

  it("is AM1021 with exit code 3 when the suite tree keeps version 3, and leaves the registry as it was", () => {
    keep("@autometa/suite-tree/registry", 3, "@autometa/suite-tree", registry);
    const error = refusal(() => readTreeRegistry());
    expect(error.code).toBe("AM1021");
    expect(error.exitCode).toBe(3);
    expect(error.message).toBe(
      'AM1021: Two Autometa packages in this process disagree about "@autometa/suite-tree/registry": ' +
        "@autometa/suite-tree keeps version 3 of it and @autometa/project expects version 2. " +
        'Install releases that were published together: run "pnpm why @autometa/suite-tree" ' +
        '(or "npm ls @autometa/suite-tree") to see what brings each, then update or dedupe.'
    );
    expect(refusal(() => resetTreeRegistry()).code).toBe("AM1021");
    expect(table().get("@autometa/suite-tree/registry")?.value).toBe(registry);
  });
});

describe("the introspection flag, kept at another version", () => {
  it("is on while a project loads, and the guard then throws AM1108", () => {
    expect(isIntrospecting()).toBe(false);
    keep("@autometa/project/introspection", 1, "@autometa/project", { onGuard: () => undefined });
    expect(isIntrospecting()).toBe(true);
    expect(refusal(() => guardIntrospection("Reading env")).code).toBe("AM1108");
  });

  it("is AM1021 when another version of the flag is kept", () => {
    keep("@autometa/project/introspection", 2, "@autometa/project", { onGuard: () => undefined });
    expect(refusal(() => isIntrospecting())).toMatchObject({ code: "AM1021", exitCode: 3 });
    expect(refusal(() => guardIntrospection("Reading env"))).toMatchObject({ code: "AM1021", exitCode: 3 });
  });
});

describe("AM1021 as a finding", () => {
  it("is a load error: exit code 3, outranking a config error", () => {
    const finding = (code: string) => ({ code, severity: "error" as const, message: "text" }) as never;
    expect(exitCodeOfDiagnostics([finding("AM1021")])).toBe(3);
    expect(exitCodeOfDiagnostics([finding("AM1004"), finding("AM1021")])).toBe(3);
    expect(exitCodeOfDiagnostics([finding("AM1004")])).toBe(2);
  });
});
