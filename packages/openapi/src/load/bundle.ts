import { basename, dirname, extname, resolve } from "node:path";

import { AM4405, AM4406, type SpecDiagnostic } from "../errors";
import { isObject, setOwn, type JsonObject, type JsonValue } from "../json";
import { escapeSegment, getAt, parsePointer, toRef, type Segments } from "../pointer";

import { readSource, type SourceFile } from "./source";
import { SECTION_OF, rewrite, type Context, type WalkHooks } from "./walk";

/** The result of reading a spec and pulling every file it references into one document. */
export interface Bundle {
  /** The root document with every external `$ref` rewritten to point inside it. */
  readonly document: JsonObject;
  readonly root: SourceFile;
  /** Every file read, root first. */
  readonly files: readonly SourceFile[];
  /** Problems found while bundling (unresolved or unsupported references). */
  readonly diagnostics: readonly SpecDiagnostic[];
  /** Where a path in `document` came from: the file, line and column. */
  locate(segments: Segments): { readonly file: string; readonly line: number; readonly column: number };
}

interface Origin {
  readonly file: SourceFile;
  readonly segments: Segments;
}

const REMOTE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

const splitRef = (ref: string): { readonly file: string; readonly fragment: string } => {
  const hash = ref.indexOf("#");
  return hash === -1 ? { file: ref, fragment: "" } : { file: ref.slice(0, hash), fragment: ref.slice(hash) };
};

const MAX_INLINE_DEPTH = 32;

/** `#thing` names a schema by its `$anchor`; `#/a/b` and `#` are JSON pointers. */
const isAnchor = (fragment: string): boolean => fragment.length > 1 && fragment.startsWith("#") && fragment[1] !== "/";

/** The place in `data` of the schema with this `$anchor`, depth first, or `undefined`. */
const findAnchor = (data: JsonValue, anchor: string, path: Segments = []): Segments | undefined => {
  if (Array.isArray(data)) {
    for (let index = 0; index < data.length; index += 1) {
      const found = findAnchor(data[index] as JsonValue, anchor, [...path, String(index)]);
      if (found) return found;
    }
    return undefined;
  }
  if (!isObject(data)) return undefined;
  if (data.$anchor === anchor && typeof data.$anchor === "string") return path;
  for (const [key, child] of Object.entries(data)) {
    const found = findAnchor(child, anchor, [...path, key]);
    if (found) return found;
  }
  return undefined;
};

/**
 * Reads the spec at `rootPath` and bundles the local files it references into one document.
 *
 * Internal references stay as they are, so circular schemas keep working and an error can name
 * `#/components/schemas/Order`. A reference to another file is copied into the matching
 * `components` section under a name taken from the reference, and the reference is rewritten to
 * point at the copy. Path items are inlined, because they have no `components` home that every
 * reader looks in. Remote references (`https://`) are not followed.
 */
export const bundle = (rootPath: string): Bundle => {
  const files = new Map<string, SourceFile>();
  const load = (path: string): SourceFile => {
    const known = files.get(path);
    if (known) return known;
    const file = readSource(path);
    files.set(path, file);
    return file;
  };

  const root = load(resolve(rootPath));
  const origins = new Map<string, Origin>([["", { file: root, segments: [] }]]);
  const originKey = (segments: Segments): string => segments.map((s) => `/${escapeSegment(s)}`).join("");

  const locate: Bundle["locate"] = (segments) => {
    for (let length = segments.length; length >= 0; length -= 1) {
      const origin = origins.get(originKey(segments.slice(0, length)));
      if (origin) {
        const position = origin.file.locate([...origin.segments, ...segments.slice(length)]);
        return { file: origin.file.path, ...position };
      }
    }
    return { file: root.path, line: 1, column: 1 };
  };

  const diagnostics: SpecDiagnostic[] = [];
  // A problem with a reference is placed on the `$ref` line itself.
  const report = (code: typeof AM4405 | typeof AM4406, message: string, path: Segments): void => {
    const at = [...path, "$ref"];
    diagnostics.push({ code, severity: "error", message, ...locate(at), pointer: toRef(at) });
  };

  const rootData: JsonObject = isObject(root.data) ? root.data : {};
  const existing = rootData.components;
  const taken = (section: string): Set<string> => {
    const names = new Set<string>();
    const base = isObject(existing) && isObject(existing[section]) ? Object.keys(existing[section] as JsonObject) : [];
    for (const name of base) names.add(name);
    for (const name of Object.keys(added[section] ?? {})) names.add(name);
    return names;
  };
  const added: Record<string, Record<string, JsonValue>> = {};
  const hoisted = new Map<string, string>();
  const inProgress = new Set<string>();
  const kept: Array<{ readonly ref: string; readonly path: Segments }> = [];

  let current = root;

  const nameFor = (section: string, file: SourceFile, fragment: Segments): string => {
    const last = fragment[fragment.length - 1];
    const preferred = (last !== undefined && last !== "" && !/^\d+$/.test(last)
      ? last
      : basename(file.path, extname(file.path))
    ).replace(/[^A-Za-z0-9._-]/g, "_");
    const used = taken(section);
    let name = preferred || "Component";
    for (let suffix = 2; used.has(name); suffix += 1) {
      name = `${preferred}${suffix}`;
    }
    return name;
  };

  const hooks: WalkHooks = {
    ref: (ref, context: Context, path, siblings) => {
      if (REMOTE.test(ref)) {
        report(
          AM4406,
          `Cannot follow the remote reference "${ref}": Autometa reads local files only. ` +
            "Save the file next to the spec and reference it by a relative path.",
          path
        );
        return undefined;
      }

      const { file: filePart, fragment } = splitRef(ref);
      let targetFile = current;
      if (filePart !== "") {
        let decoded = filePart;
        try {
          decoded = decodeURI(filePart);
        } catch {
          // Use the text as written.
        }
        targetFile = load(resolve(dirname(current.path), decoded));
      }

      if (targetFile === root) {
        // The root's own structure is kept, so its pointers stay valid in the bundle.
        // An anchor reference becomes the pointer of the schema it names, which every reader of the bundle can follow.
        const anchored = isAnchor(fragment) ? findAnchor(root.data, fragment.slice(1)) : undefined;
        const final = anchored ? toRef(anchored) : fragment === "" ? "#" : fragment;
        kept.push({ ref: final, path });
        return final === ref ? undefined : { ref: final };
      }

      const target = isAnchor(fragment) ? (findAnchor(targetFile.data, fragment.slice(1)) ?? parsePointer(fragment)) : parsePointer(fragment);
      const section = SECTION_OF[context];
      if (context !== "pathItem" && section === undefined) {
        return undefined;
      }

      const value = getAt(targetFile.data, target);
      if (value === undefined) {
        report(
          AM4405,
          `Cannot resolve "$ref: ${ref}": ${targetFile.path} has nothing at ${fragment === "" ? "its top level" : fragment}.`,
          path
        );
        return undefined;
      }

      const key = `${section ?? "pathItem"}|${targetFile.path}|${toRef(target)}`;

      if (context === "pathItem") {
        if (inProgress.has(key) || inProgress.size > MAX_INLINE_DEPTH) {
          report(AM4405, `The path item "$ref: ${ref}" refers back to itself.`, path);
          return undefined;
        }
        inProgress.add(key);
        const previous = current;
        current = targetFile;
        origins.set(originKey(path), { file: targetFile, segments: target });
        const inlined = rewrite(value, "pathItem", path, hooks);
        current = previous;
        inProgress.delete(key);
        return { inline: inlined };
      }

      const known = hoisted.get(key);

      // `components.schemas.Order: { $ref: ./order.yaml }` names the file's content: the schema
      // becomes `Order` itself, not an alias of a second copy under the file's name.
      // An alias that adds constraints of its own is not the file's content: it is hoisted like any
      // other reference, so a later plain `$ref` to the file does not inherit those constraints.
      const isAlias = !siblings && path.length === 3 && path[0] === "components" && path[1] === section;
      if (known === undefined && isAlias) {
        hoisted.set(key, path[2] as string);
        origins.set(originKey(path), { file: targetFile, segments: target });
        const previous = current;
        current = targetFile;
        const inlined = rewrite(value, context, path, hooks);
        current = previous;
        return { inline: inlined };
      }

      if (known !== undefined) {
        const final = toRef(["components", section as string, known]);
        kept.push({ ref: final, path });
        return { ref: final };
      }

      const name = nameFor(section as string, targetFile, target);
      hoisted.set(key, name);
      const bucket = (added[section as string] ??= {});
      setOwn(bucket, name, null); // Reserve the name and the order before descending, so cycles terminate.
      const home = ["components", section as string, name];
      origins.set(originKey(home), { file: targetFile, segments: target });
      const previous = current;
      current = targetFile;
      setOwn(bucket, name, rewrite(value, context, home, hooks));
      current = previous;
      const final = toRef(home);
      kept.push({ ref: final, path });
      return { ref: final };
    },
  };

  // `components` goes first, so an alias there claims its own name before a path refers to the
  // same file under another one. The original key order is restored afterwards.
  const data = rootData;
  const walkOrder: JsonObject = isObject(data.components) ? { components: data.components, ...data } : data;
  const rewritten = rewrite(walkOrder, "document", [], hooks);
  const document: JsonObject = {};
  for (const key of Object.keys(data)) {
    setOwn(document, key, (rewritten as JsonObject)[key] as JsonValue);
  }

  if (Object.keys(added).length > 0) {
    const components: JsonObject = isObject(document.components) ? { ...document.components } : {};
    for (const [section, entries] of Object.entries(added)) {
      const base = isObject(components[section]) ? (components[section] as JsonObject) : {};
      components[section] = { ...base, ...entries };
    }
    document.components = components;
  }

  for (const { ref, path } of kept) {
    const resolved = isAnchor(ref) ? findAnchor(document, ref.slice(1)) !== undefined : getAt(document, parsePointer(ref)) !== undefined;
    if (!resolved) {
      report(AM4405, `Cannot resolve "$ref: ${ref}": nothing is there.`, path);
    }
  }

  return { document, root, files: [...files.values()], diagnostics, locate };
};
