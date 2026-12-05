import { isObject, type JsonObject, type JsonSchema, type JsonValue, type OpenApiDocument } from "../json";
import { getAt, parsePointer } from "../pointer";

import { propertyKey } from "./names";

/** How tightly a type expression binds: a union must be wrapped to become an array item. */
const Binding = { Union: 0, Intersection: 1, Atom: 2 } as const;
type Binding = (typeof Binding)[keyof typeof Binding];

interface Expr {
  readonly text: string;
  readonly binding: Binding;
}

const atom = (text: string): Expr => ({ text, binding: Binding.Atom });

const wrap = (expr: Expr, atLeast: Binding): string => (expr.binding < atLeast ? `(${expr.text})` : expr.text);

const union = (members: readonly Expr[]): Expr => {
  const texts = [...new Set(members.map((member) => member.text))];
  if (texts.length === 0) return atom("never");
  if (texts.length === 1) return members[0] as Expr;
  return { text: texts.join(" | "), binding: Binding.Union };
};

const intersection = (members: readonly Expr[]): Expr => {
  const kept = members.filter((member) => member.text !== "unknown");
  if (kept.length === 0) return atom("unknown");
  if (kept.length === 1) return kept[0] as Expr;
  const texts = kept.map((member) => wrap(member, Binding.Intersection));
  return { text: texts.join(" & "), binding: Binding.Intersection };
};

const literal = (value: JsonValue): Expr => atom(JSON.stringify(value) ?? "unknown");

/** Keywords that describe a schema and do not change what it accepts. */
const ANNOTATIONS = new Set([
  "description",
  "title",
  "summary",
  "deprecated",
  "default",
  "example",
  "examples",
  "readOnly",
  "writeOnly",
  "externalDocs",
  "xml",
  "$comment",
  "$id",
  "$anchor",
  "$schema",
]);

const PRIMITIVES: Readonly<Record<string, string>> = {
  string: "string",
  number: "number",
  integer: "number",
  boolean: "boolean",
  null: "null",
};

/** A comment for a type or property: its description, and whether it is deprecated. */
export const docComment = (lines: readonly string[], indent = ""): string => {
  const text = lines.flatMap((line) => line.split("\n")).map((line) => line.replace(/\*\//g, "*\\/").trimEnd());
  if (text.length === 0) return "";
  if (text.length === 1) return `${indent}/** ${text[0]} */\n`;
  return `${indent}/**\n${text.map((line) => `${indent} *${line === "" ? "" : ` ${line}`}`).join("\n")}\n${indent} */\n`;
};

const commentLinesOf = (schema: JsonObject): string[] => {
  const lines: string[] = [];
  if (typeof schema.description === "string" && schema.description.trim() !== "") lines.push(schema.description.trim());
  if (schema.deprecated === true) lines.push("@deprecated");
  return lines;
};

export interface TypeEmitterOptions {
  readonly document: OpenApiDocument;
  /** The type name of each `#/components/schemas/X` pointer. */
  readonly componentNames: ReadonlyMap<string, string>;
}

/**
 * Turns JSON Schema (the 2020-12 dialect of an OpenAPI 3.1 document) into TypeScript type
 * expressions. A `$ref` to a component becomes that component's type name; any other `$ref` is
 * written out in place, and a cycle that does not pass through a component becomes `unknown`.
 */
export class TypeEmitter {
  constructor(private readonly options: TypeEmitterOptions) {}

  /** The type expression for a schema, as text. `indent` is the indentation of the line it starts on. */
  typeOf(schema: JsonSchema | undefined, indent = ""): string {
    return this.expr(schema, indent, new Set()).text;
  }

  private expr(schema: JsonSchema | undefined, indent: string, seen: ReadonlySet<string>): Expr {
    if (schema === undefined || schema === true) return atom("unknown");
    if (schema === false) return atom("never");

    if (typeof schema.$ref === "string") {
      const reference = this.reference(schema.$ref, indent, seen);
      const { $ref: _ref, ...siblings } = schema;
      // A sibling that constrains (OpenAPI 3.1 allows them) narrows the reference; annotations do not.
      if (Object.keys(siblings).every((key) => ANNOTATIONS.has(key))) return reference;
      return intersection([reference, this.expr(siblings, indent, seen)]);
    }
    if (schema.const !== undefined) return literal(schema.const);
    if (Array.isArray(schema.enum)) return union(schema.enum.map(literal));

    const parts: Expr[] = [];
    if (Array.isArray(schema.oneOf)) parts.push(union(schema.oneOf.map((item) => this.member(item, indent, seen))));
    if (Array.isArray(schema.anyOf)) parts.push(union(schema.anyOf.map((item) => this.member(item, indent, seen))));
    if (Array.isArray(schema.allOf)) parts.push(...schema.allOf.map((item) => this.member(item, indent, seen)));
    const own = this.shape(schema, indent, seen, parts.length > 0);
    if (own) parts.push(own);
    return parts.length === 0 ? atom("unknown") : intersection(parts);
  }

  private member(item: JsonValue, indent: string, seen: ReadonlySet<string>): Expr {
    return this.expr(typeof item === "boolean" || isObject(item) ? item : undefined, indent, seen);
  }

  private reference(ref: string, indent: string, seen: ReadonlySet<string>): Expr {
    const named = this.options.componentNames.get(ref);
    if (named !== undefined) return atom(named);
    if (seen.has(ref) || !ref.startsWith("#")) return atom("unknown");
    const target = getAt(this.options.document, parsePointer(ref));
    return this.expr(typeof target === "boolean" || isObject(target) ? target : undefined, indent, new Set([...seen, ref]));
  }

  /** The shape the `type`, `properties` and `items` keywords describe; `undefined` when they say nothing. */
  private shape(schema: JsonObject, indent: string, seen: ReadonlySet<string>, hasCombinator: boolean): Expr | undefined {
    const declared = Array.isArray(schema.type) ? schema.type : schema.type === undefined ? [] : [schema.type];
    let types = declared.filter((item): item is string => typeof item === "string");
    if (types.length === 0) {
      if (schema.properties !== undefined || schema.additionalProperties !== undefined || schema.required !== undefined) {
        types = ["object"];
      } else if (schema.items !== undefined || schema.prefixItems !== undefined) {
        types = ["array"];
      }
    }
    if (types.length === 0) return hasCombinator ? undefined : atom("unknown");
    return union(
      types.map((type) => {
        if (type === "object") return this.objectOf(schema, indent, seen);
        if (type === "array") return this.arrayOf(schema, indent, seen);
        return atom(PRIMITIVES[type] ?? "unknown");
      })
    );
  }

  private objectOf(schema: JsonObject, indent: string, seen: ReadonlySet<string>): Expr {
    const properties = isObject(schema.properties) ? schema.properties : {};
    const required = new Set(Array.isArray(schema.required) ? schema.required.filter((n): n is string => typeof n === "string") : []);
    const names = [...Object.keys(properties), ...[...required].filter((name) => !(name in properties))];
    const extra = schema.additionalProperties;

    if (names.length === 0) {
      if (isObject(extra)) return atom(`Record<string, ${this.expr(extra, indent, seen).text}>`);
      return atom("Record<string, unknown>");
    }

    const inner = `${indent}  `;
    const lines = names.map((name) => {
      const property = properties[name];
      const propertySchema = typeof property === "boolean" || isObject(property) ? property : undefined;
      const comment = isObject(property) ? docComment(commentLinesOf(property), inner) : "";
      const optional = required.has(name) ? "" : "?";
      return `${comment}${inner}${propertyKey(name)}${optional}: ${this.expr(propertySchema, inner, seen).text};`;
    });
    if (extra === true || isObject(extra)) lines.push(`${inner}[key: string]: unknown;`);
    return atom(`{\n${lines.join("\n")}\n${indent}}`);
  }

  private arrayOf(schema: JsonObject, indent: string, seen: ReadonlySet<string>): Expr {
    const item = (value: JsonValue | undefined): Expr =>
      this.expr(typeof value === "boolean" || isObject(value) ? value : undefined, indent, seen);
    if (Array.isArray(schema.prefixItems)) {
      // `prefixItems` types positions; it does not say they exist. `minItems` decides how many are
      // required, `items` what follows (nothing said: anything), and `maxItems` can cut it short.
      const minItems = typeof schema.minItems === "number" ? schema.minItems : 0;
      const maxItems = typeof schema.maxItems === "number" ? schema.maxItems : undefined;
      const positions = maxItems === undefined ? schema.prefixItems : schema.prefixItems.slice(0, maxItems);
      const fixed = positions.map((entry, index) => `${index < minItems ? item(entry).text : `${wrap(item(entry), Binding.Atom)}?`}`);
      const closed = schema.items === false || (maxItems !== undefined && maxItems <= schema.prefixItems.length);
      const rest = closed ? [] : [`...${wrap(schema.items === undefined ? atom("unknown") : item(schema.items), Binding.Atom)}[]`];
      return atom(`[${[...fixed, ...rest].join(", ")}]`);
    }
    return atom(`${wrap(item(schema.items), Binding.Atom)}[]`);
  }
}
