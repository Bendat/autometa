/** Words in a name: `back-office`, `create_order` and `createOrder` give `back`, `office`, and so on. */
const words = (text: string): string[] => text.split(/[^A-Za-z0-9]+/).filter((word) => word !== "");

const upperFirst = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/** `create-order` and `createOrder` both give `CreateOrder`. A leading digit gets a `T` in front. */
export const pascalCase = (text: string): string => {
  const joined = words(text).map(upperFirst).join("");
  if (joined === "") return "Unnamed";
  return /^[0-9]/.test(joined) ? `T${joined}` : joined;
};

/** `back-office` gives `backOffice`. */
export const camelCase = (text: string): string => {
  const pascal = pascalCase(text);
  return `${pascal.charAt(0).toLowerCase()}${pascal.slice(1)}`;
};

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** A property key as TypeScript writes it: bare when it can be, quoted when it cannot. */
export const propertyKey = (name: string): string => (IDENTIFIER.test(name) ? name : JSON.stringify(name));

/** Names the generated files use from the language, which a schema must not shadow. */
export const RESERVED_TYPE_NAMES: readonly string[] = [
  "Array",
  "Blob",
  "Boolean",
  "Date",
  "Error",
  "Function",
  "JSON",
  "Map",
  "Number",
  "Object",
  "Omit",
  "Partial",
  "Pick",
  "Promise",
  "Readonly",
  "ReadonlyArray",
  "Record",
  "Required",
  "Response",
  "Set",
  "String",
  "Symbol",
  "Types",
  "OpenApiSchema",
  "OpenApiDocument",
];

/**
 * Hands out type names. A name taken already gets a number (`Order`, `Order2`); a name the
 * language owns (`Error`, `Record`) gets `Type` added. The same name is used for the type in
 * `types.ts` and the schema in `schemas.ts`, so one name leads to both.
 */
export class NameRegistry {
  private readonly taken = new Set<string>();

  claim(preferred: string): string {
    const base = RESERVED_TYPE_NAMES.includes(preferred) ? `${preferred}Type` : preferred;
    let candidate = base;
    for (let suffix = 2; this.taken.has(candidate); suffix += 1) candidate = `${base}${suffix}`;
    this.taken.add(candidate);
    return candidate;
  }
}

/** The part of a response type's name that says which response: `200`, `4xx`, `Default`. */
export const statusSuffix = (status: string): string => (status === "default" ? "Default" : status);
