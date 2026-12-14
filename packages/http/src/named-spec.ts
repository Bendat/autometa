import { sharedState } from "@autometa/errors";

import { HTTPBuilderError } from "./builder-errors";
import { nearest } from "./suggest";
import type { HttpSpec } from "./spec";

/**
 * What `@autometa/project` records before it imports a project's step files, on every host (D-114): the project's folder,
 * and the config's `openapi.specs` (D-175). This package cannot depend on the project package, so it reads the state the way
 * the shared-state contract allows.
 */
interface ProjectState {
  readonly root: string;
  readonly openapiSpecs?:
    | Readonly<Record<string, { readonly source: string; readonly validate?: "error" | "warn" | undefined }>>
    | undefined;
}

const projectState = sharedState<ProjectState>("@autometa/project/root", 1, "@autometa/http");

/** The part of `@autometa/openapi` a name needs: the one function `autometa coverage openapi` loads its specs with. */
interface OpenapiLoader {
  loadConfiguredSpec(
    specs: NonNullable<ProjectState["openapiSpecs"]>,
    name: string,
    root: string
  ): Promise<HttpSpec>;
}

/** Each spec loaded for a name, once per process: the key is the project folder, the name and what the config says about it. */
const loaded = new Map<string, Promise<HttpSpec>>();
const finished = new Map<string, HttpSpec>();

const hasOwn = (record: object, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key);

const refuse = (name: string, problem: string): never => {
  throw new HTTPBuilderError("AM4112", `The HTTP client was given the spec "${name}", but ${problem}`);
};

/** The config's specs for a name, or the reason there is none. */
const specsOf = (name: string): { readonly root: string; readonly specs: NonNullable<ProjectState["openapiSpecs"]> } | undefined => {
  const project = projectState.read();
  if (project === undefined) return undefined;
  const specs = project.openapiSpecs;
  if (specs === undefined) {
    return refuse(
      name,
      "the config has no `openapi.specs`, so there is no spec of that name. " +
        `Add \`openapi: { specs: { "${name}": { source: "path/to/${name}.yaml" } } }\` to the config, or pass a spec object (\`loadSpec(...)\`, \`createSpec(...)\`).`
    );
  }
  if (!hasOwn(specs, name)) {
    const known = Object.keys(specs);
    const close = nearest(name, known, Math.max(2, Math.floor(name.length / 3)));
    return refuse(
      name,
      `the config's \`openapi.specs\` has no spec of that name. Known: ${known.join(", ")}.${close ? ` Did you mean "${close}"?` : ""}`
    );
  }
  return { root: project.root, specs };
};

/**
 * Checks a spec name against the config the project recorded, without loading anything: a name the config does not have
 * throws `AM4112` at once, naming the specs it does have and the nearest one. Outside a run nothing is recorded, so nothing
 * can be checked yet; the call that needs the spec says so (see {@link resolveNamedSpec}).
 */
export const checkSpecName = (name: string): void => {
  specsOf(name);
};

const keyOf = (root: string, name: string, specs: NonNullable<ProjectState["openapiSpecs"]>): string => {
  const entry = specs[name] as { source: string; validate?: string | undefined };
  return `${root}\0${name}\0${entry.source}\0${entry.validate ?? ""}`;
};

/**
 * Loads `@autometa/openapi` when a name needs it: an optional peer, so a project that never names a spec never loads it. The
 * CommonJS build turns this `import()` into a `require`, which Jest's sandbox allows (it refuses a real `import()`), and the ES
 * module build keeps it, so one line serves every host. `test/named-spec-dist.test.ts` runs both builds, and a sandbox that
 * refuses `import()`, to keep it so.
 */
const importOpenapi = async (name: string): Promise<OpenapiLoader> => {
  try {
    return (await import("@autometa/openapi")) as unknown as OpenapiLoader;
  } catch (cause) {
    return refuse(
      name,
      "`@autometa/openapi` cannot be loaded, and resolving a spec by name needs it. Install it (`@autometa/autometa` includes it), " +
        `or pass a spec object. (${(cause as Error | undefined)?.message ?? String(cause)})`
    );
  }
};

/**
 * The spec the config names, loaded from its `source` (relative to the project's folder) the way `autometa coverage openapi`
 * loads it, and kept for the rest of the process: every client that names it shares one load. A spec that cannot be read is
 * the spec loader's own error (`AM44xx`), and is tried again by the next call.
 */
export const resolveNamedSpec = (name: string): Promise<HttpSpec> => {
  const project = projectState.read();
  if (project === undefined) {
    return Promise.reject(
      new HTTPBuilderError(
        "AM4112",
        `The HTTP client was given the spec "${name}", but there is no project to resolve it against. A name is looked up in the config's ` +
          "`openapi.specs` while Autometa runs a project; outside a run (a script) pass a spec object (`loadSpec(...)`, `createSpec(...)`)."
      )
    );
  }
  let found: ReturnType<typeof specsOf>;
  try {
    found = specsOf(name);
  } catch (error) {
    return Promise.reject(error);
  }
  const { root, specs } = found as NonNullable<typeof found>;
  const key = keyOf(root, name, specs);
  const known = loaded.get(key);
  if (known) return known;
  const pending = importOpenapi(name)
    .then((openapi) => openapi.loadConfiguredSpec(specs, name, root))
    .then((spec) => {
      finished.set(key, spec);
      return spec;
    });
  loaded.set(key, pending);
  pending.catch(() => loaded.delete(key));
  return pending;
};

/** The spec a name resolved to, when an earlier call loaded it. A name that has not been loaded yet has none. */
export const loadedNamedSpec = (name: string): HttpSpec | undefined => {
  const project = projectState.read();
  const specs = project?.openapiSpecs;
  if (project === undefined || specs === undefined || !hasOwn(specs, name)) return undefined;
  return finished.get(keyOf(project.root, name, specs));
};

/** Forgets every spec loaded for a name. For this package's tests: a run never needs it. */
export const forgetNamedSpecs = (): void => {
  loaded.clear();
  finished.clear();
};
