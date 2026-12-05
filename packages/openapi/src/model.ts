import { AM4407, AM4408, AM4409, type SpecDiagnostic } from "./errors";
import { isObject, type JsonObject, type JsonSchema, type JsonValue, type OpenApiDocument } from "./json";
import { METHODS } from "./load/walk";
import { getAt, parsePointer, toRef, type Segments } from "./pointer";

/** A schema in the spec, and where it lives (a component, or a place inside an operation). */
export interface SchemaRef {
  /** The schema as written, with `$ref`s kept. */
  readonly schema: JsonSchema;
  /** JSON pointer of the schema, for example `#/components/schemas/Order`. A schema that is only a `$ref` points at its target. */
  readonly pointer: string;
}

export type ParameterLocation = "path" | "query" | "header" | "cookie";

export interface SpecParameter {
  readonly name: string;
  readonly in: ParameterLocation;
  readonly required: boolean;
  readonly deprecated: boolean;
  readonly description?: string | undefined;
  readonly schema?: SchemaRef | undefined;
}

export interface SpecContent {
  readonly mediaType: string;
  readonly schema?: SchemaRef | undefined;
}

export interface SpecRequestBody {
  readonly required: boolean;
  readonly description?: string | undefined;
  readonly content: readonly SpecContent[];
}

export interface SpecResponse {
  /** `"200"`, a class such as `"4xx"` (lower case), or `"default"`. */
  readonly status: string;
  readonly description?: string | undefined;
  readonly content: readonly SpecContent[];
}

/** Where an operation is written: the file and line it came from, when the spec was read from a file. */
export interface SpecLocation {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

export interface SpecOperation {
  /** The spec's `operationId`, or one derived from the method and path when it has none. */
  readonly id: string;
  /** True when `id` was derived: the spec had no `operationId`. */
  readonly derivedId: boolean;
  /** Upper case: `GET`, `POST`. */
  readonly method: string;
  /** The path template as written: `/orders/{orderId}`. */
  readonly path: string;
  readonly summary?: string | undefined;
  readonly description?: string | undefined;
  readonly tags: readonly string[];
  readonly deprecated: boolean;
  /** Path-level and operation-level parameters; an operation's own win by name and location. */
  readonly parameters: readonly SpecParameter[];
  readonly requestBody?: SpecRequestBody | undefined;
  readonly responses: readonly SpecResponse[];
  /** JSON pointer of the operation in the document. */
  readonly pointer: string;
  readonly location?: SpecLocation | undefined;
}

export interface SpecComponentSchema {
  /** The key under `components.schemas`. */
  readonly name: string;
  readonly pointer: string;
  readonly schema: JsonSchema;
}

export interface SpecInfo {
  readonly title: string;
  readonly version: string;
  readonly description?: string | undefined;
}

export interface SpecServer {
  readonly url: string;
  readonly description?: string | undefined;
}

/** What the model holds, beyond the document itself. */
export interface SpecModel {
  readonly info: SpecInfo;
  readonly servers: readonly SpecServer[];
  readonly operations: readonly SpecOperation[];
  readonly schemas: readonly SpecComponentSchema[];
}

export interface BuildModelOptions {
  /** Where a JSON pointer's segments are in the source, to put a file and line on each operation. */
  readonly locate?: ((segments: Segments) => SpecLocation) | undefined;
}

const str = (value: JsonValue | undefined): string | undefined => (typeof value === "string" ? value : undefined);

const MAX_REF_DEPTH = 32;

/**
 * Follows `$ref` chains inside the document. A cycle, or a missing target, gives `undefined`. A
 * Reference Object may carry its own `description` (OpenAPI 3.1): the outermost one wins, and the
 * result is a copy, so the shared target is not changed.
 */
const deref = (document: OpenApiDocument, value: JsonValue | undefined): JsonObject | undefined => {
  let current = value;
  let description: string | undefined;
  for (let depth = 0; depth < MAX_REF_DEPTH; depth += 1) {
    if (!isObject(current)) return undefined;
    const ref = current.$ref;
    if (typeof ref !== "string") return description === undefined ? current : { ...current, description };
    if (description === undefined && typeof current.description === "string") description = current.description;
    if (!ref.startsWith("#")) return undefined;
    current = getAt(document, parsePointer(ref));
  }
  return undefined;
};

/** Words in a path or a name: `/v1/cities/{cityId}/regions` gives v1, cities, By, CityId, regions. */
const words = (text: string): string[] => text.split(/[^A-Za-z0-9]+/).filter((word) => word !== "");

const capitalise = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/**
 * An `operationId` for an operation that has none, from its method and path:
 * `post /v1/admin/cities/contract-repairs` is `postV1AdminCitiesContractRepairs`, and a path
 * parameter reads as `By` plus its name (`get /orders/{orderId}` is `getOrdersByOrderId`).
 */
export const deriveOperationId = (method: string, path: string): string => {
  const parts: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "") continue;
    const parameter = /^\{(.+)\}$/.exec(segment);
    if (parameter) {
      parts.push("By", ...words(parameter[1] as string).map(capitalise));
    } else {
      parts.push(...words(segment).map(capitalise));
    }
  }
  return `${method.toLowerCase()}${parts.join("")}`;
};

const schemaRef = (schema: JsonValue | undefined, pointer: Segments): SchemaRef | undefined => {
  if (schema === undefined || (typeof schema !== "boolean" && !isObject(schema))) return undefined;
  if (isObject(schema) && typeof schema.$ref === "string" && Object.keys(schema).length === 1) {
    return { schema, pointer: schema.$ref };
  }
  return { schema, pointer: toRef(pointer) };
};

const contentOf = (owner: JsonObject, ownerPointer: Segments): SpecContent[] => {
  const content = owner.content;
  if (!isObject(content)) return [];
  const result: SpecContent[] = [];
  for (const [mediaType, entry] of Object.entries(content)) {
    const media = isObject(entry) ? entry : {};
    const schema = schemaRef(media.schema, [...ownerPointer, "content", mediaType, "schema"]);
    result.push(schema ? { mediaType, schema } : { mediaType });
  }
  return result;
};

/** Where a `$ref`-able object really lives, so its children can be pointed at. */
const resolvedPointer = (document: OpenApiDocument, value: JsonValue | undefined, own: Segments): Segments => {
  let pointer = own;
  let current = value;
  for (let depth = 0; depth < MAX_REF_DEPTH; depth += 1) {
    if (!isObject(current) || typeof current.$ref !== "string" || !current.$ref.startsWith("#")) break;
    pointer = parsePointer(current.$ref);
    current = getAt(document, pointer);
  }
  return pointer;
};

const parametersOf = (
  document: OpenApiDocument,
  list: JsonValue | undefined,
  ownerPointer: Segments
): SpecParameter[] => {
  if (!Array.isArray(list)) return [];
  const result: SpecParameter[] = [];
  list.forEach((entry, index) => {
    const own = [...ownerPointer, "parameters", String(index)];
    const parameter = deref(document, entry);
    if (!parameter) return;
    const location = str(parameter.in);
    const name = str(parameter.name);
    if (name === undefined || (location !== "path" && location !== "query" && location !== "header" && location !== "cookie")) {
      return;
    }
    const pointer = resolvedPointer(document, entry, own);
    let schema = schemaRef(parameter.schema, [...pointer, "schema"]);
    if (!schema && isObject(parameter.content)) {
      const first = Object.entries(parameter.content)[0];
      if (first && isObject(first[1])) {
        schema = schemaRef(first[1].schema, [...pointer, "content", first[0], "schema"]);
      }
    }
    result.push({
      name,
      in: location,
      required: location === "path" ? true : parameter.required === true,
      deprecated: parameter.deprecated === true,
      description: str(parameter.description),
      schema,
    });
  });
  return result;
};

/**
 * Reads operations and component schemas out of a normalised 3.1 document, and reports the
 * quality problems that need the whole operation to see: duplicate and missing `operationId`s,
 * and path templates that disagree with their path parameters.
 */
export const buildModel = (
  document: OpenApiDocument,
  options: BuildModelOptions = {}
): { readonly model: SpecModel; readonly diagnostics: readonly SpecDiagnostic[] } => {
  const diagnostics: SpecDiagnostic[] = [];
  const at = (segments: Segments): Pick<SpecDiagnostic, "file" | "line" | "column" | "pointer"> => {
    const place = options.locate?.(segments);
    return { ...(place ?? {}), pointer: toRef(segments) };
  };

  const info = isObject(document.info) ? document.info : {};
  const servers: SpecServer[] = Array.isArray(document.servers)
    ? document.servers.flatMap((entry) =>
        isObject(entry) && typeof entry.url === "string"
          ? [{ url: entry.url, description: str(entry.description) }]
          : []
      )
    : [];

  const operations: SpecOperation[] = [];
  const idsSeen = new Map<string, string>();
  const paths = isObject(document.paths) ? document.paths : {};

  // Declared ids are reserved before any is derived, so the outcome does not depend on path order.
  const declaredIds = new Set<string>();
  for (const [path, rawItem] of Object.entries(paths)) {
    if (path.startsWith("x-")) continue;
    const item = deref(document, rawItem);
    if (!item) continue;
    for (const method of METHODS) {
      const operation = item[method];
      const declared = isObject(operation) ? str(operation.operationId) : undefined;
      if (declared !== undefined) declaredIds.add(declared);
    }
  }

  for (const [path, rawItem] of Object.entries(paths)) {
    if (path.startsWith("x-")) continue;
    const item = deref(document, rawItem);
    if (!item) continue;
    // A path item that is a reference lives where the reference points: so do its children.
    const itemPointer = resolvedPointer(document, rawItem, ["paths", path]);
    const shared = Array.isArray(item.parameters) ? parametersOf(document, item.parameters, itemPointer) : [];

    for (const method of METHODS) {
      const operation = item[method];
      if (!isObject(operation)) continue;
      const pointer = [...itemPointer, method];

      const own = parametersOf(document, operation.parameters, pointer);
      const merged = [...shared.filter((p) => !own.some((o) => o.name === p.name && o.in === p.in)), ...own];

      let id = str(operation.operationId);
      let derivedId = false;
      if (id === undefined) {
        derivedId = true;
        id = deriveOperationId(method, path);
        let candidate = id;
        for (let suffix = 2; idsSeen.has(candidate) || declaredIds.has(candidate); suffix += 1) candidate = `${id}${suffix}`;
        id = candidate;
        diagnostics.push({
          code: AM4408,
          severity: "warning",
          message: `${method.toUpperCase()} ${path} has no operationId; using "${id}". Add an operationId to keep the name stable.`,
          ...at(pointer),
        });
      } else if (idsSeen.has(id)) {
        diagnostics.push({
          code: AM4407,
          severity: "error",
          message: `operationId "${id}" is used by ${idsSeen.get(id)} and by ${method.toUpperCase()} ${path}; ids must be unique.`,
          ...at([...pointer, "operationId"]),
        });
      }
      idsSeen.set(id, `${method.toUpperCase()} ${path}`);

      const declared = new Set(merged.filter((p) => p.in === "path").map((p) => p.name));
      const templated = [...path.matchAll(/\{([^}/]+)\}/g)].map((match) => match[1] as string);
      for (const name of templated) {
        if (!declared.has(name)) {
          diagnostics.push({
            code: AM4409,
            severity: "error",
            message: `${method.toUpperCase()} ${path} has a {${name}} segment but no path parameter named "${name}".`,
            ...at(pointer),
          });
        }
      }
      for (const name of declared) {
        if (!templated.includes(name)) {
          diagnostics.push({
            code: AM4409,
            severity: "error",
            message: `${method.toUpperCase()} ${path} declares the path parameter "${name}", which is not in the path.`,
            ...at(pointer),
          });
        }
      }

      const bodyOwn = [...pointer, "requestBody"];
      const rawBody = operation.requestBody;
      const body = deref(document, rawBody);
      const bodyPointer = resolvedPointer(document, rawBody, bodyOwn);
      const requestBody: SpecRequestBody | undefined = body
        ? {
            required: body.required === true,
            description: str(body.description),
            content: contentOf(body, bodyPointer),
          }
        : undefined;

      const responses: SpecResponse[] = [];
      const responsesRaw = operation.responses;
      if (isObject(responsesRaw)) {
        for (const [status, rawResponse] of Object.entries(responsesRaw)) {
          if (status.startsWith("x-")) continue;
          const response = deref(document, rawResponse);
          if (!response) continue;
          const responsePointer = resolvedPointer(document, rawResponse, [...pointer, "responses", status]);
          responses.push({
            status: status.toLowerCase(),
            description: str(response.description),
            content: contentOf(response, responsePointer),
          });
        }
      }

      const location = options.locate?.(pointer);
      operations.push({
        id,
        derivedId,
        method: method.toUpperCase(),
        path,
        summary: str(operation.summary),
        description: str(operation.description),
        tags: Array.isArray(operation.tags) ? operation.tags.filter((tag): tag is string => typeof tag === "string") : [],
        deprecated: operation.deprecated === true,
        parameters: merged,
        requestBody,
        responses,
        pointer: toRef(pointer),
        location,
      });
    }
  }

  const schemas: SpecComponentSchema[] = [];
  const components = isObject(document.components) ? document.components : {};
  if (isObject(components.schemas)) {
    for (const [name, schema] of Object.entries(components.schemas)) {
      if (typeof schema === "boolean" || isObject(schema)) {
        schemas.push({ name, pointer: toRef(["components", "schemas", name]), schema });
      }
    }
  }

  return {
    model: {
      info: { title: str(info.title) ?? "", version: str(info.version) ?? "", description: str(info.description) },
      servers,
      operations,
      schemas,
    },
    diagnostics,
  };
};
