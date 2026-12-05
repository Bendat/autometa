import { basename, extname } from "node:path";

import { isObject, setOwn, type JsonObject, type JsonValue } from "../json";
import { getAt, parsePointer, type Segments } from "../pointer";

import { EXTERNAL, eachNode } from "./nodes";
import type { SourceFile } from "./source";
import { METHODS, SCHEMA_LIST_KEYS, SCHEMA_MAP_KEYS, SCHEMA_VALUE_KEYS } from "./walk";

const PREFIX = `#/${EXTERNAL}/`;

/** Maps whose keys are names the author chose, and the `components` section their values belong in. */
const NAMED_MAPS: Readonly<Record<string, string>> = { headers: "headers", responses: "responses", links: "links", callbacks: "callbacks" };

/** The `components` section a reference at `path` belongs in, or `undefined` for one that stays where it is (a path item). */
const sectionAt = (path: readonly string[]): string | undefined => {
  const last = path[path.length - 1] as string | undefined;
  const before = path[path.length - 2] as string | undefined;
  const third = path[path.length - 3] as string | undefined;
  if (path[0] === "components" && path.length === 3) {
    // Any other component kind (`securitySchemes`, `links`, `callbacks`, ...) is hoisted into its own section by the same rule.
    return path[1] === "pathItems" ? undefined : path[1];
  }
  if (last === undefined) return undefined;
  // A name the author chose (a header called `schema`, a link called `items`) is read by the map it sits in, before it is taken for a keyword.
  // `third` being a schema map (`properties`, `$defs`, ...) means `before` is a schema the author named, not an OpenAPI map.
  const inSchema = third !== undefined && SCHEMA_MAP_KEYS.has(third);
  const named = before !== undefined && !inSchema ? NAMED_MAPS[before] : undefined;
  if (named !== undefined) return named;
  if (before === "parameters" && /^\d+$/.test(last) && !inSchema) return "parameters";
  if (last === "schema" || SCHEMA_VALUE_KEYS.has(last)) return "schemas";
  if (before !== undefined && (SCHEMA_LIST_KEYS.has(before) || SCHEMA_MAP_KEYS.has(before))) return "schemas";
  if (last === "requestBody") return "requestBodies";
  return undefined;
};

/** Whether `path` is a path item: under `paths`, `webhooks`, `components/pathItems` or a callback. */
const isPathItemAt = (path: readonly string[]): boolean =>
  (path.length === 2 && (path[0] === "paths" || path[0] === "webhooks")) ||
  (path.length === 3 && path[0] === "components" && path[1] === "pathItems") ||
  (path[path.length - 3] === "callbacks" && (path[path.length - 4] === "components" || (METHODS as readonly string[]).includes(path[path.length - 4] as string)));

const eachRef = (value: JsonValue, path: readonly string[], visit: (node: JsonObject, path: readonly string[]) => void): void =>
  eachNode(value, path, (node, at) => {
    if (typeof node.$ref === "string") visit(node, at);
  });

/** Every `$ref` string in `value`, wherever it is written (an Example Object reference counts, so does one in literal data: keeping an entry too many is harmless). */
const refsIn = (value: JsonValue, out: string[] = []): string[] => {
  if (Array.isArray(value)) value.forEach((item) => refsIn(item, out));
  else if (isObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (key === "$ref" && typeof child === "string") out.push(child);
      else refsIn(child, out);
    }
  }
  return out;
};

/** The `x-ext` ids reachable from the document outside `x-ext` itself, directly or through other entries. */
const reachableIds = (document: JsonObject): Set<string> => {
  const external = isObject(document[EXTERNAL]) ? (document[EXTERNAL] as JsonObject) : {};
  const reached = new Set<string>();
  const queue: JsonValue[] = [Object.fromEntries(Object.entries(document).filter(([key]) => key !== EXTERNAL))];
  while (queue.length > 0) {
    for (const ref of refsIn(queue.pop() as JsonValue)) {
      if (!ref.startsWith(PREFIX)) continue;
      const id = ref.slice(PREFIX.length).split("/")[0] as string;
      if (reached.has(id) || external[id] === undefined) continue;
      reached.add(id);
      queue.push(external[id] as JsonValue);
    }
  }
  return reached;
};

/**
 * Moves what other files define into `components`, under a name taken from the reference, so the
 * generated types keep the names the author gave them. A reference at a schema, parameter,
 * response, request body or header position is rewritten to the component; one anywhere else (a
 * path item) keeps pointing into `x-ext`. Returns where each moved component came from, for placing findings.
 */
export const hoistExternals = (document: JsonObject, fileOfEntry: ReadonlyMap<string, SourceFile>): Map<string, Segments> => {
  const moved = new Map<string, Segments>();
  const hoisted = new Map<string, string>();
  // A `components` (or a section) that is not an object is left as it is, for the schema check to report.
  const components = (): JsonObject | undefined => {
    if (document.components === undefined) document.components = {};
    return isObject(document.components) ? document.components : undefined;
  };
  /** What `components` holds for a section, without making it. */
  const peek = (section: string): JsonObject => {
    const all = isObject(document.components) ? document.components : {};
    return isObject(all[section]) ? (all[section] as JsonObject) : {};
  };
  const bucket = (section: string): JsonObject | undefined => {
    const all = components();
    if (all === undefined) return undefined;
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
  const claim = (section: string, ref: string, target: JsonObject): string | undefined => {
    const known = hoisted.get(`${section}:${ref}`);
    if (known !== undefined) return known;
    const home = bucket(section);
    if (home === undefined) return undefined;
    const name = nameFor(section, ref);
    setOwn(home, name, target);
    hoisted.set(`${section}:${ref}`, name);
    moved.set(JSON.stringify(["components", section, name]), parsePointer(ref));
    return name;
  };

  // A component that is only a reference to another file becomes that file's content, before any other reference claims a name.
  const kinds = isObject(document.components) ? Object.keys(document.components).filter((kind) => kind !== "pathItems") : [];
  for (const section of kinds) {
    const entries = peek(section);
    for (const [name, node] of Object.entries(entries)) {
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
        const home = JSON.stringify(["components", section, name]);
        if (!moved.has(home)) moved.set(home, parsePointer(ref));
        delete node.$ref;
        for (const [key, value] of Object.entries(target)) setOwn(node, key, value);
      }
    }
  }

  const inlined = new Map<string, number>();
  for (let pass = 0; pass < 1000; pass += 1) {
    let changed = false;
    eachNode(document, [], (node) => {
      const mapping = isObject(node.discriminator) ? node.discriminator.mapping : undefined;
      if (!isObject(mapping)) return;
      for (const [key, ref] of Object.entries(mapping)) {
        if (typeof ref !== "string" || !ref.startsWith(PREFIX)) continue;
        const target = getAt(document, parsePointer(ref));
        const name = isObject(target) ? claim("schemas", ref, target) : undefined;
        if (name === undefined) continue;
        Object.defineProperty(mapping, key, { value: `#/components/schemas/${name}`, enumerable: true, writable: true, configurable: true });
        changed = true;
      }
    });
    eachRef(document, [], (node, path) => {
      const ref = node.$ref as string;
      if (!ref.startsWith(PREFIX)) return;
      const target = getAt(document, parsePointer(ref));
      if (!isObject(target)) return;
      if (isPathItemAt(path)) {
        // A path item from another file is inlined, so it is validated, upgraded and read where it is used; what the reference sits beside wins.
        const hops = (inlined.get(path.join("/")) ?? 0) + 1;
        if (hops > 100) return; // a path item that refers back to itself was reported already
        inlined.set(path.join("/"), hops);
        moved.set(JSON.stringify(path), parsePointer(ref));
        const { $ref: _ref, ...own } = node;
        delete node.$ref;
        for (const [key, value] of Object.entries(target)) setOwn(node, key, value);
        for (const [key, value] of Object.entries(own)) setOwn(node, key, value);
        changed = true;
        return;
      }
      const section = sectionAt(path);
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
    const keep = reachableIds(document);
    for (const id of Object.keys(external)) if (!keep.has(id)) delete external[id];
    if (Object.keys(external).length === 0) delete document[EXTERNAL];
  }
  return moved;
};
