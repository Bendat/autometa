import { dirname, relative, resolve, sep } from "node:path";

import type { LoaderPlugin, ReferenceDiagnostic } from "@scalar/json-magic/bundle";

import { AM4405, AM4406, SpecError, type SpecDiagnostic } from "../errors";
import { cloneJson, isObject, type JsonObject } from "../json";
import { getAt, parsePointer, toRef, type Segments } from "../pointer";

import { hoistExternals } from "./hoist";
import { EXTERNAL, EXTERNAL_URLS, eachNode } from "./nodes";
import { readSource, type SourceFile } from "./source";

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


const splitRef = (ref: string): { readonly file: string; readonly fragment: string } => {
  const hash = ref.indexOf("#");
  return hash === -1 ? { file: ref, fragment: "" } : { file: ref.slice(0, hash), fragment: ref.slice(hash) };
};

const decoded = (text: string): string => {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
};

/** `#thing`: a reference by `$anchor`. A JSON pointer starts with `/`. */
const isAnchor = (fragment: string): boolean => fragment.length > 1 && fragment.startsWith("#") && fragment[1] !== "/";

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
  // names are handed to it as extra references under `components.schemas`, and taken out again afterwards.
  const extra: string[] = [];
  const carriers = new Set<string>();
  let result: Awaited<ReturnType<typeof bundleWithDiagnostics>>;
  let document: JsonObject;
  let fileOfEntry: Map<string, SourceFile>;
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
    const wanted = mappingFiles(document, root, fileOfEntry).filter((file) => !extra.includes(file));
    // Files already asked for are not asked for again, so a chain ends and a cycle stops without a round limit.
    if (wanted.length === 0) break;
    extra.push(...wanted);
  }
  const bundledSchemas = isObject(document.components) && isObject((document.components as JsonObject).schemas) ? ((document.components as JsonObject).schemas as JsonObject) : {};
  for (const name of carriers) delete bundledSchemas[name];
  delete document[EXTERNAL_URLS];
  if (isObject(document[EXTERNAL]) && Object.keys(document[EXTERNAL] as JsonObject).length === 0) delete document[EXTERNAL];

  /** A moved or inlined path (as `JSON.stringify` of its segments) to the `x-ext` path it came from. */
  let moved: ReadonlyMap<string, Segments> = new Map();
  const locate: Bundle["locate"] = (segments) => {
    // The longest path that was moved or inlined from another file decides where the rest of it is.
    for (let length = Math.min(segments.length, 8); length >= 2; length -= 1) {
      const origin = moved.get(JSON.stringify(segments.slice(0, length)));
      if (origin) return locate([...origin, ...segments.slice(length)]);
    }
    const entry = segments[0] === EXTERNAL && segments[1] !== undefined ? fileOfEntry.get(segments[1]) : undefined;
    if (entry) return { file: entry.path, ...entry.locate(segments.slice(2)) };
    return { file: root.path, ...root.locate(segments) };
  };

  const diagnostics: SpecDiagnostic[] = [];
  const reportAt = (code: typeof AM4405 | typeof AM4406, message: string, source: SourceFile, pointer: string): void => {
    const at = parsePointer(pointer);
    diagnostics.push({ code, severity: "error", message, file: source.path, ...source.locate(at), pointer: toRef(at) });
  };
  for (const problem of result.diagnostics) {
    const source = files.get(resolve(problem.source)) ?? root;
    describeProblem(problem, source, root, readFailures, diagnostics, reportAt);
  }

  finishReferences(document, root, fileOfEntry, files, diagnostics, locate);
  moved = hoistExternals(document, fileOfEntry);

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
/** Whether `path` is a path item: under `paths`, `webhooks` or `components/pathItems`. */
const isPathItemAt = (path: readonly string[]): boolean =>
  (path.length === 2 && (path[0] === "paths" || path[0] === "webhooks")) ||
  (path.length === 3 && path[0] === "components" && path[1] === "pathItems");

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

/** The files that `discriminator.mapping` values name and that the bundle does not hold yet, relative to the root file's folder. */
const mappingFiles = (document: JsonObject, root: SourceFile, fileOfEntry: ReadonlyMap<string, SourceFile>): string[] => {
  const held = new Set([root.path, ...[...fileOfEntry.values()].map((file) => file.path)]);
  const wanted = new Set<string>();
  eachNode(document, [], (node, path) => {
    const mapping = isObject(node.discriminator) ? node.discriminator.mapping : undefined;
    if (!isObject(mapping)) return;
    for (const target of Object.values(mapping)) {
      if (typeof target !== "string" || REMOTE.test(target) || !isFileMapping(target)) continue;
      const { file } = splitRef(target);
      if (file === "") continue;
      const owner = (path[0] === EXTERNAL && path[1] !== undefined ? fileOfEntry.get(path[1]) : undefined) ?? root;
      const absolute = resolve(dirname(owner.path), decoded(file));
      if (!held.has(absolute)) wanted.add(relative(dirname(root.path), absolute).split(sep).join("/"));
    }
  });
  return [...wanted];
};

/** Whether a mapping value is written as a reference to a file or a fragment, rather than being a schema name. */
const isFileMapping = (value: string): boolean => value.includes("/") || value.includes("#") || /\.(json|ya?ml)$/i.test(value);

const finishReferences = (
  document: JsonObject,
  root: SourceFile,
  fileOfEntry: ReadonlyMap<string, SourceFile>,
  files: ReadonlyMap<string, SourceFile>,
  diagnostics: SpecDiagnostic[],
  locate: Bundle["locate"]
): void => {
  const entryOfFile = new Map<string, string>();
  for (const [id, file] of fileOfEntry) entryOfFile.set(file.path, id);

  const anchors = new Map<string, Segments>();
  eachNode(document, [], (node, path) => {
    if (typeof node.$anchor === "string" && !anchors.has(node.$anchor)) anchors.set(node.$anchor, path);
  });

  const ownerOf = (path: readonly string[]): SourceFile =>
    (path[0] === EXTERNAL && path[1] !== undefined ? fileOfEntry.get(path[1]) : undefined) ?? root;

  eachNode(document, [], (node, path) => {
    if (typeof node.$ref === "string" && isPathItemAt(path) && refersBackToItself(document, node.$ref)) {
      const at = [...path, "$ref"];
      diagnostics.push({
        code: AM4405,
        severity: "error",
        message: `Cannot resolve "$ref: ${node.$ref}": the path item refers back to itself.`,
        ...locate(at),
        pointer: toRef(at),
      });
    }
    if (typeof node.$ref === "string") {
      const { file, fragment } = splitRef(node.$ref);
      if (file === "" && isAnchor(fragment)) {
        const target = anchors.get(fragment.slice(1));
        if (target) {
          node.$ref = toRef(target);
        } else {
          const at = [...path, "$ref"];
          diagnostics.push({
            code: AM4405,
            severity: "error",
            message: `Cannot resolve "$ref: ${node.$ref}": no schema declares that $anchor.`,
            ...locate(at),
            pointer: toRef(at),
          });
        }
      }
    }
    const discriminator = node.discriminator;
    if (!isObject(discriminator) || !isObject(discriminator.mapping)) return;
    const mapping = discriminator.mapping;
    for (const [name, target] of Object.entries(mapping)) {
      if (typeof target !== "string" || !isFileMapping(target)) continue;
      const { file, fragment } = splitRef(target);
      if (REMOTE.test(target)) continue;
      const owner = ownerOf(path);
      const absolute = file === "" ? owner.path : resolve(dirname(owner.path), decoded(file));
      const id = absolute === root.path ? undefined : entryOfFile.get(absolute);
      if (absolute !== root.path && (id === undefined || !files.has(absolute))) {
        const at = [...path, "discriminator", "mapping", name];
        diagnostics.push({
          code: AM4405,
          severity: "error",
          message: `Cannot resolve "$ref: ${target}": ${absolute} was not loaded.`,
          ...locate(at),
          pointer: toRef(at),
        });
        continue;
      }
      const at = [...path, "discriminator", "mapping", name];
      if (isAnchor(fragment)) {
        // `#cat` names a $anchor, not a pointer segment: it is found the way a `$ref` to it is.
        const anchored = anchors.get(fragment.slice(1));
        if (anchored === undefined) {
          diagnostics.push({ code: AM4405, severity: "error", message: `Cannot resolve "$ref: ${target}": no schema declares that $anchor.`, ...locate(at), pointer: toRef(at) });
        } else {
          Object.defineProperty(mapping, name, { value: toRef(anchored), enumerable: true, writable: true, configurable: true });
        }
        continue;
      }
      const rest = fragment === "" ? [] : parsePointer(fragment);
      const into = id === undefined ? rest : [EXTERNAL, id as string, ...rest];
      if (rest.length > 0 && getAt(document, into) === undefined) {
        // The file is there but nothing is at the fragment: the same finding as a `$ref` to it.
        diagnostics.push({
          code: AM4405,
          severity: "error",
          message: `Cannot resolve "$ref: ${target}": ${absolute} has nothing at ${fragment}.`,
          ...locate(at),
          pointer: toRef(at),
        });
        continue;
      }
      const value = id === undefined ? (fragment === "" ? "#" : fragment) : toRef(into);
      Object.defineProperty(mapping, name, { value, enumerable: true, writable: true, configurable: true });
    }
  });
};
