import { basename, extname } from "node:path";

import { isObject, setOwn, type JsonObject, type JsonValue } from "../json";
import { getAt, parsePointer, type Segments } from "../pointer";

import { EXTERNAL, eachNode } from "./nodes";
import type { SourceFile } from "./source";
import { SCHEMA_LIST_KEYS, SCHEMA_MAP_KEYS, SCHEMA_VALUE_KEYS } from "./walk";

const PREFIX = `#/${EXTERNAL}/`;

const SECTIONS = ["schemas", "parameters", "responses", "requestBodies", "headers", "examples"];

/** The `components` section a reference at `path` belongs in, or `undefined` for one that stays where it is (a path item). */
const sectionAt = (path: readonly string[]): string | undefined => {
  const last = path[path.length - 1] as string | undefined;
  const before = path[path.length - 2] as string | undefined;
  const third = path[path.length - 3] as string | undefined;
  if (path[0] === "components" && path.length === 3) {
    return SECTIONS.includes(path[1] as string) ? path[1] : undefined;
  }
  if (last === undefined) return undefined;
  if (last === "schema" || SCHEMA_VALUE_KEYS.has(last)) return "schemas";
  if (before !== undefined && (SCHEMA_LIST_KEYS.has(before) || SCHEMA_MAP_KEYS.has(before))) return "schemas";
  if (before === "parameters" && /^\d+$/.test(last) && third !== "properties") return "parameters";
  if (before === "responses" && third !== "properties") return "responses";
  if (before === "headers") return "headers";
  if (last === "requestBody") return "requestBodies";
  return undefined;
};

const eachRef = (value: JsonValue, path: readonly string[], visit: (node: JsonObject, path: readonly string[]) => void): void =>
  eachNode(value, path, (node, at) => {
    if (typeof node.$ref === "string") visit(node, at);
  });

/** The `x-ext` ids reachable from the document outside `x-ext` itself, directly or through other entries. */
const reachableIds = (document: JsonObject): Set<string> => {
  const external = isObject(document[EXTERNAL]) ? (document[EXTERNAL] as JsonObject) : {};
  const reached = new Set<string>();
  const queue: JsonValue[] = [Object.fromEntries(Object.entries(document).filter(([key]) => key !== EXTERNAL))];
  while (queue.length > 0) {
    const next = queue.pop() as JsonValue;
    eachRef(next, [], (node) => {
      const ref = node.$ref as string;
      if (!ref.startsWith(PREFIX)) return;
      const id = ref.slice(PREFIX.length).split("/")[0] as string;
      if (reached.has(id) || external[id] === undefined) return;
      reached.add(id);
      queue.push(external[id] as JsonValue);
    });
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
  const components = (): JsonObject => {
    if (!isObject(document.components)) document.components = {};
    return document.components as JsonObject;
  };
  const bucket = (section: string): JsonObject => {
    const all = components();
    if (!isObject(all[section])) all[section] = {};
    return all[section] as JsonObject;
  };

  const nameFor = (section: string, ref: string): string => {
    const segments = parsePointer(ref);
    const tail = segments.length > 2 ? (segments[segments.length - 1] as string) : "";
    const file = fileOfEntry.get(segments[1] as string);
    const preferred = (/^\d+$/.test(tail) ? "" : tail) || (file ? basename(file.path, extname(file.path)) : "") || "Component";
    const used = bucket(section);
    let name = preferred;
    for (let suffix = 2; Object.prototype.hasOwnProperty.call(used, name); suffix += 1) name = `${preferred}${suffix}`;
    return name;
  };

  /** The component name for the content at `ref`, giving it one the first time. */
  const claim = (section: string, ref: string, target: JsonObject): string => {
    const known = hoisted.get(`${section}:${ref}`);
    if (known !== undefined) return known;
    const name = nameFor(section, ref);
    setOwn(bucket(section), name, target);
    hoisted.set(`${section}:${ref}`, name);
    moved.set(`${section}/${name}`, parsePointer(ref));
    return name;
  };

  // A component that is only a reference to another file becomes that file's content, before any other reference claims a name.
  for (const section of SECTIONS) {
    const entries = isObject(components()[section]) ? (components()[section] as JsonObject) : {};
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
        if (!moved.has(`${section}/${name}`)) moved.set(`${section}/${name}`, parsePointer(ref));
        delete node.$ref;
        for (const [key, value] of Object.entries(target)) setOwn(node, key, value);
      }
    }
  }

  for (let pass = 0; pass < 1000; pass += 1) {
    let changed = false;
    eachNode(document, [], (node) => {
      const mapping = isObject(node.discriminator) ? node.discriminator.mapping : undefined;
      if (!isObject(mapping)) return;
      for (const [key, ref] of Object.entries(mapping)) {
        if (typeof ref !== "string" || !ref.startsWith(PREFIX)) continue;
        const target = getAt(document, parsePointer(ref));
        if (!isObject(target)) continue;
        Object.defineProperty(mapping, key, {
          value: `#/components/schemas/${claim("schemas", ref, target)}`,
          enumerable: true,
          writable: true,
          configurable: true,
        });
        changed = true;
      }
    });
    eachRef(document, [], (node, path) => {
      const ref = node.$ref as string;
      if (!ref.startsWith(PREFIX)) return;
      const section = sectionAt(path);
      if (section === undefined) return;
      const target = getAt(document, parsePointer(ref));
      if (!isObject(target)) return;
      const name = claim(section, ref, target);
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
