import { DiagnosticError } from "@autometa/errors";
import { describe, expect, it } from "vitest";

import { AM4401, AM4403, AM4404, AM4414, SpecError, computeSpecHash, createSpec, formatDiagnostic, isSpecError, loadSpec, type SpecDiagnostic } from "../index";
import { canonicalJson, cloneJson } from "../json";
import { getAt, parsePointer, toRef } from "../pointer";
import { nearest } from "../spec";

import { MINIMAL, fixture, useTempFiles } from "./helpers";

describe("pointers", () => {
  it.each([
    ["", []],
    ["#", []],
    ["/", [""]],
    ["#/components/schemas/Order", ["components", "schemas", "Order"]],
    ["#/paths/~1orders~1{id}/get", ["paths", "/orders/{id}", "get"]],
    ["/a~0b", ["a~b"]],
    ["#/a%20b", ["a b"]],
    ["#/a%zzb", ["a%zzb"]],
  ])("reads %j as %j", (text, expected) => {
    expect(parsePointer(text)).toEqual(expected);
  });

  it("writes segments back as a reference", async () => {
    expect(toRef([])).toBe("#");
    expect(toRef(["paths", "/orders/{id}", "get"])).toBe("#/paths/~1orders~1{id}/get");
  });

  it("finds a value through objects and arrays, and says nothing for a path that is not there", async () => {
    const value = { a: { list: [{ name: "x" }, "y"] }, n: null };
    expect(getAt(value, ["a", "list", "0", "name"])).toBe("x");
    expect(getAt(value, ["a", "list", "1"])).toBe("y");
    expect(getAt(value, [])).toBe(value);
    expect(getAt(value, ["a", "list", "one"])).toBeUndefined();
    expect(getAt(value, ["a", "missing"])).toBeUndefined();
    expect(getAt(value, ["a", "list", "1", "deeper"])).toBeUndefined();
    expect(getAt(value, ["toString"])).toBeUndefined();
  });
});

describe("json helpers", () => {
  it("prints the same text whatever the key order", async () => {
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe(canonicalJson({ a: [{ c: 2, d: 1 }], b: 1 }));
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it("copies deeply", async () => {
    const original = { a: [{ b: 1 }], c: null, d: "x" };
    const copy = cloneJson(original);
    expect(copy).toEqual(original);
    expect(copy.a[0]).not.toBe(original.a[0]);
  });
});

describe("formatDiagnostic and SpecError", () => {
  const base: SpecDiagnostic = { code: AM4404, severity: "error", message: "info is wrong" };

  it("prints the code and message, then adds the place as far as it is known", async () => {
    expect(formatDiagnostic(base)).toBe("AM4404 info is wrong");
    expect(formatDiagnostic({ ...base, file: "/p/specs/a.yaml" })).toBe("AM4404 /p/specs/a.yaml info is wrong");
    expect(formatDiagnostic({ ...base, file: "/p/specs/a.yaml", line: 3 })).toBe("AM4404 /p/specs/a.yaml:3 info is wrong");
    expect(formatDiagnostic({ ...base, file: "/p/specs/a.yaml", line: 3, column: 5 }, { cwd: "/p" })).toBe(
      "AM4404 specs/a.yaml:3:5 info is wrong"
    );
    expect(formatDiagnostic({ ...base, file: "/elsewhere/a.yaml", line: 1 }, { cwd: "/p/" })).toBe(
      "AM4404 /elsewhere/a.yaml:1 info is wrong"
    );
    expect(formatDiagnostic({ ...base, file: "C:\\p\\specs\\a.yaml", line: 1 }, { cwd: "C:\\p" })).toBe(
      "AM4404 specs/a.yaml:1 info is wrong"
    );
  });

  it("states a single error by itself, and lists several", async () => {
    const warning: SpecDiagnostic = { code: AM4401, severity: "warning", message: "careful" };
    const one = new SpecError([warning, base]);
    expect(one.message).toBe("AM4404 info is wrong");
    expect(one.code).toBe(AM4404);
    expect(one.exitCode).toBe(2);
    expect(one.name).toBe("SpecError");
    expect(one.diagnostics).toHaveLength(2);

    const onlyWarnings = new SpecError([warning]);
    expect(onlyWarnings.message).toBe("AM4401 careful");

    const many = new SpecError([base, { ...base, message: "paths is wrong" }]);
    expect(many.message).toBe("2 problems in the OpenAPI spec:\n  AM4404 info is wrong\n  AM4404 paths is wrong");
  });
});

describe("createSpec", () => {
  const document = {
    openapi: "3.1.0",
    info: { title: "Cafe", version: "1" },
    paths: { "/menu": { get: { operationId: "listMenu", responses: { "200": { description: "ok" } } } } },
  };

  it("builds a handle from a normalised document, with ids derived when none are given", async () => {
    const spec = createSpec({ name: "cafe", source: "specs/cafe.yaml", hash: "sha256:abc", declaredVersion: "3.0.3", document });
    expect(spec.ids).toEqual({ listMenu: "listMenu" });
    expect(spec.operation("listMenu").path).toBe("/menu");
    expect(spec.hash).toBe("sha256:abc");
    expect(spec.diagnostics).toEqual([]);
  });

  it("uses the ids it is given, so generated code can type them", async () => {
    const ids = { listMenu: "listMenu" } as const;
    const spec = createSpec({ name: "cafe", source: "s", hash: "h", declaredVersion: "3.1.0", document, ids });
    expect(spec.ids).toBe(ids);
  });

  it("lists the known operations when an unknown id has no close match", async () => {
    const spec = createSpec({ name: "cafe", source: "s", hash: "h", declaredVersion: "3.1.0", document });
    try {
      spec.operation("zzzzzzzz");
      expect.unreachable();
    } catch (error) {
      expect((error as SpecError).code).toBe(AM4414);
      expect((error as Error).message).toBe('AM4414 No operation "zzzzzzzz" in cafe. Known operations: listMenu.');
    }
  });

  it("ranks near matches by distance, then name", async () => {
    expect(nearest("getOrdr", ["getOrder", "getOrders", "listMenu", "getOrdr2"])).toEqual(["getOrder", "getOrdr2", "getOrders"]);
    expect(nearest("abc", ["xyz"])).toEqual([]);
  });
});

describe("loadSpec: where the file is and what it holds", () => {
  const write = useTempFiles();

  it("reads a spec by a path relative to cwd, and shows a spec outside cwd by its full path", async () => {
    const dir = write({ "specs/api.yaml": `${MINIMAL}paths: {}\n`, "elsewhere.yaml": `${MINIMAL}paths: {}\n` });
    expect((await loadSpec("specs/api.yaml", { cwd: dir })).source).toBe("specs/api.yaml");
    expect((await loadSpec("specs/api.yaml", { cwd: dir })).name).toBe("api");
    expect((await loadSpec("../elsewhere.yaml", { cwd: `${dir}/specs` })).source).toBe("../elsewhere.yaml");
  });

  it("names a file with no extension by its whole name", async () => {
    const dir = write({ openapi: `${MINIMAL}paths: {}\n` });
    expect((await loadSpec("openapi", { cwd: dir })).name).toBe("openapi");
  });

  it("reads from the working folder when no cwd is given", async () => {
    expect((await loadSpec(fixture("cafe-3.1.yaml"))).source).toMatch(/cafe-3\.1\.yaml$/);
  });

  it.each([
    ["an empty file", ""],
    ["a file holding a list", "- a\n- b\n"],
    ["a file holding a number", "42\n"],
  ])("says %s has no openapi version", async (_name, text) => {
    const dir = write({ "api.yaml": text });
    try {
      await loadSpec("api.yaml", { cwd: dir });
      expect.unreachable();
    } catch (error) {
      expect((error as SpecError).code).toBe(AM4403);
      expect((error as Error).message).toContain('no "openapi" field');
    }
  });

  it("says a version that is not a string is unknown", async () => {
    const dir = write({ "api.yaml": "openapi: 3\ninfo: {title: t, version: '1'}\npaths: {}\n" });
    try {
      await loadSpec("api.yaml", { cwd: dir });
      expect.unreachable();
    } catch (error) {
      expect((error as SpecError).code).toBe(AM4403);
    }
  });

  it.each(["3.1", "4.0.0", "2.0"])("does not read openapi: %s", async (version) => {
    const dir = write({ "api.yaml": `openapi: '${version}'\ninfo: {title: t, version: '1'}\npaths: {}\n` });
    await expect(loadSpec("api.yaml", { cwd: dir })).rejects.toThrow(/is not supported/);
  });

  it("reads a spec whose operations are all that is in it, and no components", async () => {
    const dir = write({ "api.yaml": `${MINIMAL}paths:\n  /a:\n    get: {operationId: a, responses: {'200': {description: ok}}}\n` });
    const spec = await loadSpec("api.yaml", { cwd: dir });
    expect(spec.schemas).toEqual([]);
    expect(spec.servers).toEqual([]);
  });
});

describe("SpecError", () => {
  it("is a DiagnosticError: the code and detail are the first finding's, and it exits 2", () => {
    const error = new SpecError([{ code: AM4414, severity: "error", message: "No operation" }]);
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error.name).toBe("SpecError");
    expect(error.code).toBe(AM4414);
    expect(error.detail).toBe("No operation");
    expect(error.exitCode).toBe(2);
    expect(error.diagnostics).toHaveLength(1);
    expect(error.message).toBe("AM4414 No operation");
  });
});

describe("isSpecError", () => {
  it("recognises a SpecError, and nothing else", async () => {
    const error = new SpecError([{ code: AM4414, severity: "error", message: "No operation" }]);
    expect(isSpecError(error)).toBe(true);
    expect(isSpecError(Object.assign(new Error("x"), { name: "SpecError", diagnostics: [] }))).toBe(false);
    expect(isSpecError(Object.assign(new Error("x"), { name: "SpecError", code: "AM4404", diagnostics: [] }))).toBe(true);
    expect(isSpecError(Object.assign(new Error("x"), { name: "ProjectError", code: "AM1201", diagnostics: [] }))).toBe(false);
    expect(isSpecError(new Error("x"))).toBe(false);
    expect(isSpecError(Object.assign(new Error("x"), { name: "SpecError" }))).toBe(false);
    expect(isSpecError("SpecError")).toBe(false);
  });
});

describe("the spec hash", () => {
  const write = useTempFiles();
  const document = {
    openapi: "3.1.0",
    info: { title: "Pantry", version: "1.0.0" },
    paths: { "/items": { get: { operationId: "listItems", responses: { "200": { description: "The items." } } } } },
  };
  /** The same document with its keys in another order. */
  const reordered = { paths: document.paths, info: { version: "1.0.0", title: "Pantry" }, openapi: "3.1.0" };

  it("is sha256: and the digest of the document with its keys sorted at every depth", async () => {
    const hash = computeSpecHash(document);

    expect(hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(computeSpecHash(reordered)).toBe(hash);
    expect(computeSpecHash({ ...document, info: { ...document.info, version: "1.0.1" } })).not.toBe(hash);
  });

  it("is what createSpec gives a spec built without a hash, and what loadSpec gives the same file", async () => {
    const dir = write({ "pantry.json": JSON.stringify(document) });
    const loaded = await loadSpec("pantry.json", { cwd: dir });
    const built = createSpec({ name: "pantry", source: "pantry.json", declaredVersion: "3.1.0", document });

    expect(built.hash).toBe(computeSpecHash(document));
    expect(built.hash).toBe(loaded.hash);
    expect(built.operation("listItems").path).toBe("/items");
  });

  it("is the one a caller gives when it has one (generated code does, for the document it embeds)", async () => {
    const built = createSpec({ name: "pantry", source: "pantry.json", declaredVersion: "3.1.0", hash: "sha256:given", document });
    expect(built.hash).toBe("sha256:given");
  });
});
