import { dirname, resolve } from "node:path";

import type { LoaderPlugin, ReferenceDiagnostic } from "@scalar/json-magic/bundle";

import { AM4405, AM4406, SpecError, type SpecDiagnostic } from "../errors";
import { cloneJson, isObject, type JsonObject } from "../json";
import { getAt, parsePointer, toRef, type Segments } from "../pointer";

import { EXTERNAL, EXTERNAL_URLS, decoded, hoistExternals, isAnchor, referenceTo, splitRef } from "./hoist";
import { readSource, type SourceFile } from "./source";
import { walkDocument } from "./walk";

/** The result of reading a spec and pulling every file it references into one document. */
export interface Bundle {
  /**
   * The root document with every external `$ref` rewritten to point inside it. What a file
   * brings in sits under the top-level `x-ext` key, and a reference to it is `#/x-ext/<id>/...`.
   */
  readonly document: JsonObject;
  readonly root: SourceFile;
  /** Every file read, root first. */
  readonly files: readonly SourceFile[];
  /** Problems found while bundling (unresolved or unsupported references). */
  readonly diagnostics: readonly SpecDiagnostic[];
  /** Where a path in `document` came from: the file, line and column. */
  locate(segments: Segments): { readonly file: string; readonly line: number; readonly column: number };
}

const REMOTE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;


/**
 * Reads the spec at `rootPath` and bundles the local files it references into one document.
 *
 * `@scalar/json-magic` follows the references and does the bundling; this wraps it. Internal
 * references stay as they are, so circular schemas keep working and an error can name
 * `#/components/schemas/Order`. A reference to another file points into `x-ext`, where that
 * file's content is copied once, however many places refer to it. References are followed where
 * OpenAPI allows them (not inside examples, enum values or `x-*` extensions). Only local files
 * are read: a remote reference (`https://`) is reported (AM4406), never fetched.
 */
export const bundle = async (rootPath: string): Promise<Bundle> => {
  const files = new Map<string, SourceFile>();
  const readFailures = new Map<string, readonly SpecDiagnostic[]>();
  const read = (path: string): SourceFile => {
    const known = files.get(path);
    if (known) return known;
    const file = readSource(path);
    files.set(path, file);
    return file;
  };

  const root = read(resolve(rootPath));
  const rootData: JsonObject = isObject(root.data) ? root.data : {};

  // The reader is ours, so every file keeps the line map its findings are placed with.
  const local: LoaderPlugin = {
    type: "loader",
    validate: (value) => !REMOTE.test(value),
    exec: async (value) => {
      // `./my%20schema.yaml` names `my schema.yaml`; a name that is not valid percent-encoding is a plain name.
      const raw = resolve(value);
      const wanted = [decoded(raw), raw];
      let failure: readonly SpecDiagnostic[] = [];
      for (const path of new Set(wanted)) {
        try {
          const file = read(path);
          return { ok: true, data: file.data, raw: "" };
        } catch (error) {
          if (error instanceof SpecError) failure = error.diagnostics;
        }
      }
      readFailures.set(wanted[0] as string, failure);
      return { ok: false };
    },
  };
  // Remote references are never fetched: this loader only says they cannot be read.
  const remote: LoaderPlugin = { type: "loader", validate: (value) => REMOTE.test(value), exec: async () => ({ ok: false }) };

  // The library is ES-module only; a dynamic import() loads it from the CommonJS build as well, with no require(esm).
  const { bundleWithDiagnostics } = await import("@scalar/json-magic/bundle");
  /** Which file each `x-ext` entry holds, for placing findings. */
  const entriesOf = (document: JsonObject): Map<string, SourceFile> => {
    const urls = isObject(document[EXTERNAL_URLS]) ? (document[EXTERNAL_URLS] as JsonObject) : {};
    const byId = new Map<string, SourceFile>();
    for (const [id, from] of Object.entries(urls)) {
      if (typeof from !== "string") continue;
      const file = files.get(resolve(dirname(root.path), decoded(from)));
      if (file) byId.set(id, file);
    }
    return byId;
  };

  // A `discriminator.mapping` value names a file without a `$ref`, so the library does not follow it. Files only a mapping
  // names are handed to it as extra references under `components.schemas`, and taken out again before hoisting.
  const extra: string[] = [];
  const carriers = new Set<string>();
  let result: Awaited<ReturnType<typeof bundleWithDiagnostics>>;
  let document: JsonObject;
  let fileOfEntry: ReadonlyMap<string, SourceFile> = new Map();
  /** The `x-ext` path each object that came from another file started at. */
  let origins = new WeakMap<object, Segments>();
  const locate: Bundle["locate"] = (segments) => {
    if (segments[0] !== EXTERNAL) {
      // The deepest object on the way that came from another file decides where the rest of it is.
      let at: unknown = document;
      let found: { origin: Segments; depth: number } | undefined;
      for (let depth = 0; depth <= segments.length && typeof at === "object" && at !== null; depth += 1) {
        const origin = origins.get(at);
        if (origin) found = { origin, depth };
        at = (at as Record<string, unknown>)[segments[depth] as string];
      }
      if (found) return locate([...found.origin, ...segments.slice(found.depth)]);
    }
    const entry = segments[0] === EXTERNAL && segments[1] !== undefined ? fileOfEntry.get(segments[1]) : undefined;
    if (entry) return { file: entry.path, ...entry.locate(segments.slice(2)) };
    return { file: root.path, ...root.locate(segments) };
  };

  let found: SpecDiagnostic[] = [];
  for (;;) {
    const input = cloneJson(rootData) as Record<string, unknown>;
    if (extra.length > 0) {
      const components = isObject(input.components) ? (input.components as Record<string, unknown>) : (input.components = {}) as Record<string, unknown>;
      const schemas = isObject(components.schemas) ? (components.schemas as Record<string, unknown>) : (components.schemas = {}) as Record<string, unknown>;
      // Each carrier gets a name no schema has, and only those names are taken out again.
      let counter = 0;
      for (const file of extra) {
        while (Object.prototype.hasOwnProperty.call(schemas, `__autometa_mapping_${counter}`)) counter += 1;
        carriers.add(`__autometa_mapping_${counter}`);
        schemas[`__autometa_mapping_${counter}`] = { $ref: file };
      }
    }
    result = await bundleWithDiagnostics(input, {
      plugins: [remote, local],
      origin: root.path.replace(/\\/g, "/"), // the library works in forward-slash paths, as on every platform
      treeShake: false,
      urlMap: true,
      traversal: "document",
    });
    document = result.document as JsonObject;
    fileOfEntry = entriesOf(document);
    const bundledSchemas = isObject(document.components) && isObject((document.components as JsonObject).schemas) ? ((document.components as JsonObject).schemas as JsonObject) : {};
    for (const name of carriers) delete bundledSchemas[name];
    delete document[EXTERNAL_URLS];

    origins = new WeakMap();
    found = [];
    reportPathItemCycles(document, found, locate);
    const requested = new Set(extra.map((file) => resolve(dirname(root.path), file)));
    const wanted = hoistExternals(document, { root, files, fileOfEntry, requested, origins, diagnostics: found, locate });
    // Files already asked for are not asked for again, so a chain ends and a cycle stops without a round limit.
    const fresh = wanted.map((file) => referenceTo(root, file)).filter((file) => !extra.includes(file));
    if (fresh.length === 0) break;
    extra.push(...fresh);
  }

  const diagnostics: SpecDiagnostic[] = [];
  const reportAt = (code: typeof AM4405 | typeof AM4406, message: string, source: SourceFile, pointer: string): void => {
    const at = parsePointer(pointer);
    diagnostics.push({ code, severity: "error", message, file: source.path, ...source.locate(at), pointer: toRef(at) });
  };
  for (const problem of result.diagnostics) {
    const source = files.get(resolve(problem.source)) ?? root;
    describeProblem(problem, source, root, readFailures, diagnostics, reportAt);
  }
  diagnostics.push(...found);
  resolveAnchors(document, origins, diagnostics, locate);

  return { document, root, files: [...files.values()], diagnostics, locate };
};

const describeProblem = (
  problem: ReferenceDiagnostic,
  source: SourceFile,
  root: SourceFile,
  readFailures: ReadonlyMap<string, readonly SpecDiagnostic[]>,
  diagnostics: SpecDiagnostic[],
  reportAt: (code: typeof AM4405 | typeof AM4406, message: string, source: SourceFile, pointer: string) => void
): void => {
  const { reference } = problem;
  if (REMOTE.test(reference)) {
    reportAt(
      AM4406,
      `Cannot follow the remote reference "${reference}": Autometa reads local files only. ` +
        "Save the file next to the spec and reference it by a relative path.",
      source,
      problem.pointer
    );
    return;
  }
  const { file, fragment } = splitRef(reference);
  if (problem.kind === "unresolved-document") {
    const target = resolve(dirname(source.path), decoded(file));
    const failure = readFailures.get(target);
    // A file that cannot be read or parsed stops the load, whatever `validate` says.
    if (failure && failure.length > 0) throw new SpecError(failure);
    reportAt(AM4405, `Cannot resolve "$ref: ${reference}": ${target} cannot be read.`, source, problem.pointer);
    return;
  }
  // An anchor in the same file is reported once, by the pass that looks for the declaration.
  if (file === "" && isAnchor(fragment)) return;
  if (file === "" && source === root) {
    reportAt(AM4405, `Cannot resolve "$ref: ${reference}": nothing is there.`, source, problem.pointer);
    return;
  }
  const where = file === "" ? source.path : resolve(dirname(source.path), decoded(file));
  const hint = isAnchor(fragment)
    ? " A reference to a $anchor in another file is not supported: point at the schema with a JSON pointer."
    : "";
  reportAt(
    AM4405,
    `Cannot resolve "$ref: ${reference}": ${where} has nothing at ${fragment === "" ? "its top level" : fragment}.${hint}`,
    source,
    problem.pointer
  );
};

/**
 * What the bundler leaves for this wrapper to finish, in the schemas of the bundle (not in
 * examples, enum values or `x-*` extensions, where a `$ref` or `$anchor` is data):
 *
 * - a reference by `$anchor` (`#thing`) becomes the pointer of the schema that declares it, so
 *   every reader of the bundle (the type emitter, the standalone schema) can follow it; an anchor
 *   nothing declares is AM4405;
 * - a `discriminator.mapping` value that names a file (`./types.json#/Cat`) points into `x-ext`
 *   like the `oneOf` entries it goes with.
 */
/** Whether following a chain of `$ref`-only objects from `ref` comes back to one it has already been through. */
const refersBackToItself = (document: JsonObject, ref: string): boolean => {
  const seen = new Set<string>();
  let current: string | undefined = ref;
  while (current !== undefined) {
    if (seen.has(current)) return true;
    seen.add(current);
    if (!current.startsWith("#/")) return false;
    const target = getAt(document, parsePointer(current));
    current = isObject(target) && typeof target.$ref === "string" ? target.$ref : undefined;
  }
  return false;
};

/** A path item that refers back to itself through other files can never be read. */
const reportPathItemCycles = (document: JsonObject, diagnostics: SpecDiagnostic[], locate: Bundle["locate"]): void => {
  walkDocument(document, "document", [], (node, context, path) => {
    if (context !== "pathItem" || typeof node.$ref !== "string" || !refersBackToItself(document, node.$ref)) return;
    const at = [...path, "$ref"];
    diagnostics.push({
      code: AM4405,
      severity: "error",
      message: `Cannot resolve "$ref: ${node.$ref}": the path item refers back to itself.`,
      ...locate(at),
      pointer: toRef(at),
    });
  });
};

/**
 * A `$anchor` is declared by a schema, and `#thing` (in a `$ref` or a discriminator mapping) names it. The reference becomes the
 * pointer to that schema, so everything downstream reads pointers only. Run after hoisting, when every schema is in its place.
 */
const resolveAnchors = (document: JsonObject, origins: WeakMap<object, Segments>, diagnostics: SpecDiagnostic[], locate: Bundle["locate"]): void => {
  // An anchor belongs to the document that declares it: `#thing` is read in the file it is written in.
  const documentOf = (node: object): string => origins.get(node)?.[1] ?? "";
  const anchors = new Map<string, Segments>();
  walkDocument(document, "document", [], (node, context, path) => {
    const key = `${documentOf(node)}#${node.$anchor}`;
    if (context === "schema" && typeof node.$anchor === "string" && !anchors.has(key)) anchors.set(key, path);
  });
  const missing = (target: string, at: Segments): void => {
    diagnostics.push({
      code: AM4405,
      severity: "error",
      message: `Cannot resolve "$ref: ${target}": no schema declares that $anchor.`,
      ...locate(at),
      pointer: toRef(at),
    });
  };
  walkDocument(document, "document", [], (node, context, path) => {
    if (typeof node.$ref === "string") {
      const { file, fragment } = splitRef(node.$ref);
      if (file === "" && isAnchor(fragment)) {
        const target = anchors.get(`${documentOf(node)}${fragment}`);
        if (target) node.$ref = toRef(target);
        else missing(node.$ref, [...path, "$ref"]);
      }
    }
    const mapping = context === "schema" && isObject(node.discriminator) ? node.discriminator.mapping : undefined;
    if (!isObject(mapping)) return;
    for (const [name, value] of Object.entries(mapping)) {
      if (typeof value !== "string" || !value.startsWith("#") || !isAnchor(value)) continue;
      const target = anchors.get(`${documentOf(node)}${value}`);
      if (target) Object.defineProperty(mapping, name, { value: toRef(target), enumerable: true, writable: true, configurable: true });
      else missing(value, [...path, "discriminator", "mapping", name]);
    }
  });
};
