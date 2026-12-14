import type { ErrorObject, ValidateFunction } from "ajv";
import Ajv2020 from "ajv/dist/2020.js";
import Ajv04 from "ajv-draft-04";
import addFormats from "ajv-formats";
import { openapi as schemas } from "@readme/openapi-schemas";

import { AM4403, type SpecDiagnostic } from "../errors";
import type { JsonObject } from "../json";
import { parsePointer, type Segments } from "../pointer";


/** The OpenAPI versions Autometa reads. Swagger 2.0 is not read yet. */
export type SpecFamily = "3.0" | "3.1" | "3.2";

/**
 * Works out which family an `openapi` value belongs to. Returns a diagnostic, without a file,
 * for a missing or unsupported version; the caller adds the location.
 */
export const familyOf = (
  document: JsonObject
): { readonly family: SpecFamily; readonly declared: string } | { readonly problem: string } => {
  const declared = document.openapi;
  if (typeof declared !== "string") {
    if (typeof document.swagger === "string") {
      return {
        problem:
          `This is a Swagger ${document.swagger} document. Autometa reads OpenAPI 3.0, 3.1 and 3.2 for now; ` +
          "convert it with a tool such as swagger2openapi first.",
      };
    }
    return { problem: 'The document has no "openapi" field, so its version is unknown. Expected "3.0.x", "3.1.x" or "3.2.x".' };
  }
  if (/^3\.0\.\d+/.test(declared)) return { family: "3.0", declared };
  if (/^3\.1\.\d+/.test(declared)) return { family: "3.1", declared };
  if (/^3\.2\.\d+/.test(declared)) return { family: "3.2", declared };
  return {
    problem:
      `OpenAPI version "${declared}" is not supported. Autometa reads 3.0.x, 3.1.x and 3.2.x for now` +
      (declared.startsWith("2") ? " (Swagger 2.0 is planned)." : "."),
  };
};

export const versionDiagnostic = (problem: string): Omit<SpecDiagnostic, "file" | "line" | "column"> => ({
  code: AM4403,
  severity: "error",
  message: problem,
  pointer: "#/openapi",
});

const validators: Partial<Record<SpecFamily, ValidateFunction>> = {};

interface AjvLike {
  compile(schema: object): ValidateFunction;
}
type AjvConstructor = new (options: object) => AjvLike;

/** Ajv and its plugins are CommonJS with a `default` export; ESM and CJS builds see them differently. */
const unwrap = <T>(module: unknown): T => {
  const candidate = module as { default?: unknown };
  return (candidate.default ?? module) as T;
};

/**
 * The 3.1 and 3.2 schemas reach the Schema Object through `$dynamicRef: "#meta"`, so a dialect can
 * extend it. Ajv resolves that reference to the wrong definition, and Autometa uses no custom
 * dialect, so it becomes the plain reference it stands for.
 */
const staticMeta = (schema: object): object =>
  JSON.parse(JSON.stringify(schema).split('"$dynamicRef":"#meta"').join('"$ref":"#/$defs/schema"')) as object;

const validatorFor = (family: SpecFamily): ValidateFunction => {
  const cached = validators[family];
  if (cached) return cached;

  // The 3.0 schema is JSON Schema draft-04; the 3.1 and 3.2 schemas are 2020-12.
  const Ajv = unwrap<AjvConstructor>(family === "3.0" ? Ajv04 : Ajv2020);
  const ajv = new Ajv({ strict: false, allErrors: true, logger: false });
  unwrap<(instance: unknown) => unknown>(addFormats)(ajv);
  const schema = family === "3.0" ? (schemas.v3 as object) : staticMeta(family === "3.2" ? schemas.v32 : schemas.v31);
  const validate = ajv.compile(schema);
  validators[family] = validate;
  return validate;
};

/** One problem the OpenAPI schema found, before it is tied to a file and line. */
export interface SchemaProblem {
  readonly path: Segments;
  readonly message: string;
}

const BRANCHING = new Set(["oneOf", "anyOf", "if", "then", "else", "not"]);

const describe = (error: ErrorObject): string => {
  const params = error.params as Record<string, unknown>;
  switch (error.keyword) {
    case "enum": {
      const allowed = params.allowedValues;
      return Array.isArray(allowed)
        ? `must be one of: ${allowed.map((value) => String(value)).join(", ")}`
        : (error.message ?? "has an invalid value");
    }
    case "additionalProperties":
      return `has an unexpected property "${String(params.additionalProperty)}"`;
    case "required":
      return `is missing the required property "${String(params.missingProperty)}"`;
    case "type":
      return `must be ${Array.isArray(params.type) ? params.type.join(" or ") : String(params.type)}`;
    case "not":
      return "has a combination of fields the OpenAPI schema does not allow";
    case "oneOf":
    case "anyOf":
      return "does not match any shape the OpenAPI schema allows";
    default:
      return error.message ?? "is not valid";
  }
};

/** What to report when filtering left nothing: `not` errors say the cause best, then the other branch errors. */
const fallbackErrors = (errors: readonly ErrorObject[]): ErrorObject[] => {
  const usable = errors.filter((error) => !(error.keyword === "required" && (error.params as { missingProperty?: string }).missingProperty === "$ref"));
  const nots = usable.filter((error) => error.keyword === "not");
  if (nots.length > 0) return nots;
  const branches = usable.filter((error) => BRANCHING.has(error.keyword));
  return branches.length > 0 ? branches : usable;
};

/**
 * Checks a bundled document against the official OpenAPI JSON Schema for its family, and
 * returns every problem. The official schema reports each alternative of a `oneOf` that failed,
 * which buries the real cause; those branch errors are dropped, and a `required` error is
 * dropped when a more specific error exists below it.
 */
export const checkAgainstSchema = (document: JsonObject, family: SpecFamily): SchemaProblem[] => {
  const validate = validatorFor(family);
  if (validate(document)) {
    return [];
  }
  const errors = [...(validate.errors ?? [])];

  const branchPaths = new Set(errors.filter((error) => BRANCHING.has(error.keyword)).map((error) => error.instancePath));
  // Detail from the `then` and `else` of a condition is noise: the condition's own message says it.
  const specific = errors.filter(
    (error) => !BRANCHING.has(error.keyword) && !error.schemaPath.includes("/then/") && !error.schemaPath.includes("/else/")
  );
  const paths = specific.map((error) => error.instancePath);

  const kept = specific.filter((error) => {
    if (error.keyword !== "required") return true;
    const params = error.params as { missingProperty?: string };
    if (params.missingProperty === "$ref") return false;
    if (!branchPaths.has(error.instancePath)) return true;
    // Alternatives were tried here: a deeper error is the cause, so the missing keys are noise.
    return !paths.some((other) => other.startsWith(`${error.instancePath}/`));
  });

  // Each alternative of a `oneOf` reports its own `enum`: one problem lists them all.
  const enums = new Map<string, { allowed: Set<string>; error: ErrorObject }>();
  for (const error of kept) {
    if (error.keyword !== "enum") continue;
    const entry = enums.get(error.instancePath) ?? { allowed: new Set<string>(), error };
    const allowed = (error.params as { allowedValues?: unknown }).allowedValues;
    if (Array.isArray(allowed)) {
      for (const value of allowed) entry.allowed.add(String(value));
    }
    enums.set(error.instancePath, entry);
  }

  // A rule written only with `not`, `oneOf` or a condition leaves no specific error: keep the
  // branch errors rather than report a failed validation as a pass.
  const reported = kept.length > 0 ? kept : fallbackErrors(errors);

  const seen = new Set<string>();
  const problems: SchemaProblem[] = [];
  for (const error of reported) {
    const path = parsePointer(error.instancePath);
    const where = path.length === 0 ? "the document" : toDotted(path);
    let message: string;
    if (error.keyword === "enum") {
      const entry = enums.get(error.instancePath);
      message = `${where} must be one of: ${[...(entry?.allowed ?? [])].join(", ")}`;
    } else {
      message = `${where} ${describe(error)}`;
    }
    const key = `${error.instancePath}|${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    problems.push({ path, message });
  }
  return problems;
};

/** `["paths", "/orders", "get", "parameters", "0"]` as `paths["/orders"].get.parameters[0]`. */
const toDotted = (path: Segments): string =>
  path.reduce((text, segment) => {
    if (/^\d+$/.test(segment)) return `${text}[${segment}]`;
    if (!/^[A-Za-z_$][A-Za-z0-9_$-]*$/.test(segment)) return `${text}[${JSON.stringify(segment)}]`;
    return text === "" ? segment : `${text}.${segment}`;
  }, "");

