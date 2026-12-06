import { basename, dirname, extname, relative, resolve, sep } from "node:path";

import { AM4405, type SpecDiagnostic } from "../errors";
import { isObject, setOwn, type JsonObject, type JsonValue } from "../json";
import { getAt, parsePointer, toRef, type Segments } from "../pointer";

import type { SourceFile } from "./source";
import { walkDocument, type Context } from "./walk";

/** The key the bundler keeps the content of other files under, and the map of where each entry came from. */
export const EXTERNAL = "x-ext";
export const EXTERNAL_URLS = "x-ext-urls";

const PREFIX = `#/${EXTERNAL}/`;
const REMOTE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

/** The `components` section the content of a kind of object is kept in. A path item is not: it is inlined where it is used. */
const SECTION_OF: Partial<Record<Context, string>> = {
  schema: "schemas",
  parameter: "parameters",
  requestBody: "requestBodies",
  response: "responses",
  header: "headers",
  example: "examples",
  link: "links",
  callback: "callbacks",
  securityScheme: "securitySchemes",
};

/** Whether a `discriminator.mapping` value is written as a reference to a file or a fragment, rather than being a schema name. */
const isFileMapping = (value: string): boolean => value.includes("/") || value.includes("#") || /\.(json|ya?ml)$/i.test(value);

/** `#thing`: a reference by `$anchor`. A JSON pointer starts with `/`. */
export const isAnchor = (fragment: string): boolean => fragment.length > 1 && fragment.startsWith("#") && fragment[1] !== "/";

export const decoded = (text: string): string => {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
};

export const splitRef = (ref: string): { readonly file: string; readonly fragment: string } => {
  const hash = ref.indexOf("#");
  return hash === -1 ? { file: ref, fragment: "" } : { file: ref.slice(0, hash), fragment: ref.slice(hash) };
};

/** What hoisting needs to know about the bundle it works on. */
export interface HoistEnv {
  readonly root: SourceFile;
  /** Every file read, by path. */
  readonly files: ReadonlyMap<string, SourceFile>;
  /** Which file each `x-ext` entry holds. */
  readonly fileOfEntry: ReadonlyMap<string, SourceFile>;
  /** Files already asked for as extra references; one of them that is still missing is a finding, not a reason to ask again. */
  readonly requested: ReadonlySet<string>;
  /** The `x-ext` path each object of an external file came from. Filled in here, once, and carried to whatever copies the object's content. */
  readonly origins: WeakMap<object, Segments>;
  readonly diagnostics: SpecDiagnostic[];
  locate(segments: Segments): { readonly file: string; readonly line: number; readonly column: number };
}

/**
 * Moves what other files define into `components`, under a name taken from the reference, so the
 * generated types keep the names the author gave them. What a reference is is read from the
 * document's grammar (`walkDocument`): a reference where the grammar puts a schema, parameter,
 * response, request body, header, example, link, callback or security scheme goes to that
 * `components` section; a path item from another file is inlined, with what sits beside the
 * `$ref` winning. The other files' `discriminator.mapping` values are resolved the same way.
 * Returns the files that only a mapping names and that the bundle does not hold yet.
 */
export const hoistExternals = (document: JsonObject, env: HoistEnv): string[] => {
  const { root, files, fileOfEntry, origins, diagnostics } = env;
  // Every object of an external file is marked with where it is in the bundle. Hoisting and inlining move these very
  // objects, and copy an object's content onto the node that referred to it with `inherit`, so an object always
  // knows its true file, however many files the references passed through.
  const mark = (value: unknown, path: Segments, seen = new Set<object>()): void => {
    if (typeof value !== "object" || value === null || seen.has(value)) return;
    seen.add(value);
    if (!origins.has(value)) origins.set(value, path);
    for (const [key, child] of Object.entries(value)) mark(child, [...path, key], seen);
  };
  if (isObject(document[EXTERNAL])) for (const [id, content] of Object.entries(document[EXTERNAL] as JsonObject)) mark(content, [EXTERNAL, id]);
  const inherit = (node: JsonObject, from: JsonValue): void => {
    const origin = typeof from === "object" && from !== null ? origins.get(from) : undefined;
    if (origin) origins.set(node, origin);
  };
  const entryOfFile = new Map<string, string>();
  for (const [id, file] of fileOfEntry) entryOfFile.set(file.path, id);
  const hoisted = new Map<string, string>();
  const wanted = new Set<string>();

  // A `components` (or a section) that is not an object is left as it is, for the schema check to report.
  const peek = (section: string): JsonObject => {
    const all = isObject(document.components) ? document.components : {};
    return isObject(all[section]) ? (all[section] as JsonObject) : {};
  };
  const bucket = (section: string): JsonObject | undefined => {
    if (document.components === undefined) document.components = {};
    const all = document.components;
    if (!isObject(all)) return undefined;
    if (all[section] === undefined) all[section] = {};
    return isObject(all[section]) ? (all[section] as JsonObject) : undefined;
  };

  const nameFor = (section: string, ref: string): string => {
    const segments = parsePointer(ref);
    const tail = segments.length > 2 ? (segments[segments.length - 1] as string) : "";
    const file = fileOfEntry.get(segments[1] as string);
    const preferred = (/^\d+$/.test(tail) ? "" : tail) || (file ? basename(file.path, extname(file.path)) : "") || "Component";
    const safe = preferred.replace(/[^A-Za-z0-9._-]/g, "_");
    const used = peek(section);
    let name = safe;
    for (let suffix = 2; Object.prototype.hasOwnProperty.call(used, name); suffix += 1) name = `${safe}${suffix}`;
    return name;
  };

  /** The component name for the content at `ref`, giving it one the first time. */
  const claim = (section: string, ref: string, target: JsonValue): string | undefined => {
    const known = hoisted.get(`${section}:${ref}`);
    if (known !== undefined) return known;
    const home = bucket(section);
    if (home === undefined) return undefined;
    const name = nameFor(section, ref);
    setOwn(home, name, target);
    hoisted.set(`${section}:${ref}`, name);
    return name;
  };

  // A component that is only a reference to another file becomes that file's content, before any other reference claims a name.
  const kinds = isObject(document.components) ? Object.keys(document.components).filter((kind) => kind !== "pathItems") : [];
  for (const section of kinds) {
    for (const [name, node] of Object.entries(peek(section))) {
      for (let hops = 0; hops < 100 && isObject(node) && Object.keys(node).length === 1 && typeof node.$ref === "string"; hops += 1) {
        const ref = node.$ref;
        if (!ref.startsWith(PREFIX)) break;
        const target = getAt(document, parsePointer(ref));
        if (!isObject(target)) break;
        const earlier = hoisted.get(`${section}:${ref}`);
        if (earlier !== undefined && earlier !== name) {
          node.$ref = `#/components/${section}/${earlier}`;
          break;
        }
        hoisted.set(`${section}:${ref}`, name);
        delete node.$ref;
        for (const [key, value] of Object.entries(target)) setOwn(node, key, value);
        inherit(node, target);
      }
    }
  }

  // Every pass reads the whole document again, so a finding is made once.
  const reported = new Set<string>();
  const report = (message: string, at: Segments): void => {
    if (reported.has(toRef(at))) return;
    reported.add(toRef(at));
    diagnostics.push({ code: AM4405, severity: "error", message, ...env.locate(at), pointer: toRef(at) });
  };

  /** Mapping values already pointed at their target, so a later pass does not read the result as a reference to a file. */
  const settled = new WeakMap<object, Set<string>>();
  const settle = (mapping: JsonObject, name: string): void => {
    settled.set(mapping, (settled.get(mapping) ?? new Set<string>()).add(name));
  };

  /** Where the schema that declares `$anchor: name` is in the bundle: in the root file (`id` undefined) or in the file held at `x-ext/<id>`. */
  const findAnchor = (id: string | undefined, name: string): Segments | undefined => {
    let found: Segments | undefined;
    const visit = (node: JsonObject, context: string, path: Segments): void => {
      if (found === undefined && context === "schema" && node.$anchor === name) found = path;
    };
    if (id === undefined) {
      walkDocument(document, "document", [], (node, context, path) => {
        if (origins.get(node) === undefined) visit(node, context, path);
      });
    } else if (isObject((document[EXTERNAL] as JsonObject)[id])) {
      const content = (document[EXTERNAL] as JsonObject)[id] as JsonObject;
      // A file that is a whole OpenAPI document is read from its top, so the anchors under `components` are found; any other file is a Schema Object.
      walkDocument(content, typeof content.openapi === "string" ? "document" : "schema", [EXTERNAL, id], visit);
    }
    return found;
  };

  /** The file a node was written in: the one its origin names, else the root. */
  const ownerOf = (node: JsonObject): SourceFile => {
    const origin = origins.get(node);
    return (origin && origin[1] !== undefined ? fileOfEntry.get(origin[1]) : undefined) ?? root;
  };

  /**
   * Where the schema a reference by `$anchor` names is in the bundle, as a pointer: `./models.yaml#cat`, or `#cat` read in the
   * file `node` was written in. `undefined` when it cannot be pointed at yet: the file is asked for (`wanted`) or the finding is made.
   */
  const anchorRef = (node: JsonObject, target: string, at: Segments): string | undefined => {
    const { file, fragment } = splitRef(target);
    const owner = ownerOf(node);
    const absolute = file === "" ? owner.path : resolve(dirname(owner.path), decoded(file));
    const name = fragment.slice(1);
    const id = absolute === root.path ? undefined : entryOfFile.get(absolute);
    if (id === undefined && absolute !== root.path) {
      if (env.requested.has(absolute)) report(`Cannot resolve "$ref: ${target}": ${absolute} was not loaded.`, at);
      else wanted.add(absolute);
      return undefined;
    }
    const found = findAnchor(id, name);
    if (!found) {
      report(`Cannot resolve "$ref: ${target}": no schema in ${absolute} declares that $anchor.`, at);
      return undefined;
    }
    return toRef(found);
  };

  /** The anchors the document holds outside `x-ext`, by the file they were written in: `<x-ext id>#<name>`. Read again each pass. */
  let visible = new Set<string>();
  const seeVisible = (): void => {
    visible = new Set<string>();
    walkDocument(document, "document", [], (node, context) => {
      const id = origins.get(node)?.[1];
      if (context === "schema" && typeof node.$anchor === "string" && id !== undefined) visible.add(`${id}#${node.$anchor}`);
    });
  };

  /**
   * `#cat` written in an external file names a schema of that file. Hoisting copies only what a reference reaches, so the schema
   * can be left behind in the file, and the file dropped with it. It is hoisted like the target of a pointer, then, and
   * `resolveAnchors` points the reference at it once it sits in `components`. An anchor nothing declares is reported there.
   */
  const keepAnchor = (node: JsonObject, target: string): boolean => {
    const id = origins.get(node)?.[1];
    const { file, fragment } = splitRef(target);
    if (id === undefined || file !== "" || !isAnchor(fragment) || visible.has(`${id}#${fragment.slice(1)}`)) return false;
    const found = findAnchor(id, fragment.slice(1));
    const schema = found ? getAt(document, found) : undefined;
    if (!found || schema === undefined || claim("schemas", toRef(found), schema) === undefined) return false;
    visible.add(`${id}#${fragment.slice(1)}`);
    return true;
  };

  /** Points each `discriminator.mapping` value that names a file at what the bundle holds of it. */
  const resolveMapping = (node: JsonObject, path: readonly string[]): boolean => {
    const mapping = isObject(node.discriminator) ? node.discriminator.mapping : undefined;
    if (!isObject(mapping)) return false;
    let changed = false;
    for (const [name, target] of Object.entries(mapping)) {
      if (typeof target !== "string" || REMOTE.test(target) || !isFileMapping(target) || settled.get(mapping)?.has(name)) continue;
      const { file, fragment } = splitRef(target);
      // `#thing` names a schema of the file the mapping is written in. In the root file `resolveAnchors` reads it; in another file
      // the schema is hoisted, if the hoisting left it behind.
      if (file === "" && isAnchor(fragment)) {
        if (keepAnchor(node, target)) changed = true;
        continue;
      }
      if (target.startsWith(PREFIX)) continue;
      const at = [...path, "discriminator", "mapping", name];
      let value: string;
      if (isAnchor(fragment)) {
        const found = anchorRef(node, target, at);
        if (found === undefined) continue;
        value = found;
      } else {
        const owner = ownerOf(node);
        const absolute = file === "" ? owner.path : resolve(dirname(owner.path), decoded(file));
        const rest = fragment === "" ? [] : parsePointer(fragment);
        if (absolute === root.path) {
          if (rest.length > 0 && getAt(document, rest) === undefined) {
            report(`Cannot resolve "$ref: ${target}": ${absolute} has nothing at ${fragment}.`, at);
            continue;
          }
          value = fragment === "" ? "#" : fragment;
        } else {
          const id = entryOfFile.get(absolute);
          if (id === undefined || !files.has(absolute)) {
            if (env.requested.has(absolute)) report(`Cannot resolve "$ref: ${target}": ${absolute} was not loaded.`, at);
            else wanted.add(absolute);
            continue;
          }
          if (rest.length > 0 && getAt(document, [EXTERNAL, id, ...rest]) === undefined) {
            // The file is there but nothing is at the fragment: the same finding as a `$ref` to it.
            report(`Cannot resolve "$ref: ${target}": ${absolute} has nothing at ${fragment}.`, at);
            continue;
          }
          value = toRef([EXTERNAL, id, ...rest]);
        }
      }
      Object.defineProperty(mapping, name, { value, enumerable: true, writable: true, configurable: true });
      // A reference into `x-ext` is claimed below and settled then; a root pointer is final.
      if (!value.startsWith(PREFIX)) settle(mapping, name);
      changed = true;
    }
    return changed;
  };

  const inlined = new Map<string, number>();
  for (let pass = 0; pass < 1000; pass += 1) {
    let changed = false;
    seeVisible();
    walkDocument(document, "document", [], (node, context, path) => {
      if (context === "schema") {
        if (resolveMapping(node, path)) changed = true;
        const mapping = isObject(node.discriminator) ? node.discriminator.mapping : undefined;
        if (isObject(mapping)) {
          for (const [key, ref] of Object.entries(mapping)) {
            if (typeof ref !== "string" || !ref.startsWith(PREFIX)) continue;
            const target = getAt(document, parsePointer(ref));
            const name = target !== undefined ? claim("schemas", ref, target) : undefined;
            if (name === undefined) continue;
            Object.defineProperty(mapping, key, { value: `#/components/schemas/${name}`, enumerable: true, writable: true, configurable: true });
            settle(mapping, key);
            changed = true;
          }
        }
      }
      // `$ref: '#cat'` is read in the file it is written in, `$ref: './models.yaml#cat'` in the file it names.
      if (typeof node.$ref === "string" && !REMOTE.test(node.$ref) && isAnchor(splitRef(node.$ref).fragment)) {
        if (splitRef(node.$ref).file === "") {
          if (context === "schema" && keepAnchor(node, node.$ref)) changed = true;
        } else if (context !== "schema") {
          // An anchor names a schema, so a reference to one from anywhere else has nothing to point at.
          report(`Cannot resolve "$ref: ${node.$ref}": a $anchor names a schema, and this reference is not in a schema position.`, [...path, "$ref"]);
        } else {
          const target = anchorRef(node, node.$ref, [...path, "$ref"]);
          if (target !== undefined) {
            node.$ref = target;
            changed = true;
          }
        }
      }
      const ref = node.$ref;
      if (typeof ref !== "string" || !ref.startsWith(PREFIX)) return;
      const target = getAt(document, parsePointer(ref));
      if (target === undefined) return;
      if (context === "pathItem") {
        if (!isObject(target)) return; // not an object: the schema check reports it where it is
        // A path item from another file is inlined, so it is validated, upgraded and read where it is used; what the reference sits beside wins.
        const hops = (inlined.get(path.join("/")) ?? 0) + 1;
        if (hops > 100) return; // a path item that refers back to itself was reported already
        inlined.set(path.join("/"), hops);
        const { $ref: _ref, ...own } = node;
        delete node.$ref;
        for (const [key, value] of Object.entries(target)) setOwn(node, key, value);
        inherit(node, target);
        for (const [key, value] of Object.entries(own)) setOwn(node, key, value);
        changed = true;
        return;
      }
      const section = SECTION_OF[context];
      if (section === undefined) return;
      const name = claim(section, ref, target);
      if (name === undefined) return;
      node.$ref = `#/components/${section}/${name}`;
      changed = true;
    });
    if (!changed) break;
  }

  // What nothing refers to any longer is dropped, so the document does not carry two copies.
  const external = isObject(document[EXTERNAL]) ? (document[EXTERNAL] as JsonObject) : undefined;
  if (external) {
    const keep = reachableIds(document, external);
    for (const id of Object.keys(external)) if (!keep.has(id)) delete external[id];
    if (Object.keys(external).length === 0) delete document[EXTERNAL];
  }
  return [...wanted];
};

/** Every `$ref` string in `value`, and every `discriminator.mapping` value, wherever written (keeping an entry too many is harmless). */
const refsIn = (value: unknown, out: string[] = []): string[] => {
  if (Array.isArray(value)) value.forEach((item) => refsIn(item, out));
  else if (isObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (key === "$ref" && typeof child === "string") out.push(child);
      else if (key === "mapping" && isObject(child)) for (const target of Object.values(child)) typeof target === "string" && out.push(target);
      else refsIn(child, out);
    }
  }
  return out;
};

/** The `x-ext` ids reachable from the document outside `x-ext` itself, directly or through other entries. */
const reachableIds = (document: JsonObject, external: JsonObject): Set<string> => {
  const reached = new Set<string>();
  const queue: unknown[] = [Object.fromEntries(Object.entries(document).filter(([key]) => key !== EXTERNAL))];
  while (queue.length > 0) {
    const next = queue.pop();
    for (const ref of refsIn(next)) {
      if (!ref.startsWith(PREFIX)) continue;
      const id = ref.slice(PREFIX.length).split("/")[0] as string;
      if (reached.has(id) || external[id] === undefined) continue;
      reached.add(id);
      queue.push(external[id]);
    }
  }
  return reached;
};

/** The path of a file relative to the root file's folder, as a reference to it. */
export const referenceTo = (root: SourceFile, absolute: string): string => relative(dirname(root.path), absolute).split(sep).join("/");
