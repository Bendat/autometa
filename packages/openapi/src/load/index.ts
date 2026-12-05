import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve, sep } from "node:path";

import { AM4404, SpecError, type SpecDiagnostic } from "../errors";
import { canonicalJson } from "../json";
import { buildModel } from "../model";
import { toRef } from "../pointer";
import { finishSpec, type SpecHandle } from "../spec";

import { bundle } from "./bundle";
import { upgradeDocument } from "./upgrade";
import { checkAgainstSchema, familyOf, versionDiagnostic } from "./validate";

export interface LoadSpecOptions {
  /** The name the spec goes by. Defaults to the file name without its extension. */
  readonly name?: string | undefined;
  /** Folder that relative `source` paths and the handle's `source` are measured from. Default `process.cwd()`. */
  readonly cwd?: string | undefined;
  /**
   * `"error"` (the default) stops at any problem. `"warn"` reports a spec that breaks the
   * OpenAPI schema, or has unresolved references, as warnings and loads it anyway: for specs a
   * team does not own. A file that cannot be read or parsed, or an unsupported version, still stops.
   */
  readonly validate?: "error" | "warn" | undefined;
}

const defaultName = (path: string): string => {
  const base = path.split(/[\\/]/).pop() ?? path;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
};

const posix = (path: string): string => path.split(sep).join("/");

/**
 * Loads an OpenAPI 3.0 or 3.1 spec from a local YAML or JSON file.
 *
 * The file and every local file it references are read and bundled into one document, checked
 * against the official OpenAPI JSON Schema, and upgraded to the 3.1 model, so every spec version
 * has one code path from here on. Every problem found is reported at once, with the file and
 * line it is on, in a {@link SpecError}.
 */
export const loadSpec = async (source: string, options: LoadSpecOptions = {}): Promise<SpecHandle> => {
  const cwd = resolve(options.cwd ?? process.cwd());
  const absolute = isAbsolute(source) ? source : resolve(cwd, source);
  const label = posix(relative(cwd, absolute) || source);
  const fail = (diagnostics: readonly SpecDiagnostic[], cause?: unknown): never => {
    if (diagnostics.length === 0 && cause !== undefined) throw cause;
    throw new SpecError(diagnostics, { cwd });
  };

  let bundled: Awaited<ReturnType<typeof bundle>>;
  try {
    bundled = await bundle(absolute);
  } catch (error) {
    // A file that cannot be read or parsed: say so with paths relative to `cwd`, like every other finding.
    return fail(error instanceof SpecError ? error.diagnostics : [], error);
  }
  const version = familyOf(bundled.document);
  if ("problem" in version) {
    const place = bundled.locate(["openapi"]);
    return fail([{ ...versionDiagnostic(version.problem), ...place }]);
  }

  const diagnostics: SpecDiagnostic[] = [...bundled.diagnostics];

  for (const problem of checkAgainstSchema(bundled.document, version.family)) {
    diagnostics.push({
      code: AM4404,
      severity: "error",
      message: problem.message,
      ...bundled.locate(problem.path),
      pointer: toRef(problem.path),
    });
  }

  const upgraded = upgradeDocument(bundled.document, version.family);
  const built = buildModel(upgraded, {
    locate: (segments) => bundled.locate(segments),
  });
  diagnostics.push(...built.diagnostics);

  const tolerate = options.validate === "warn";
  const final: SpecDiagnostic[] = diagnostics
    .map((entry): SpecDiagnostic => (tolerate && entry.severity === "error" ? { ...entry, severity: "warning" } : entry))
    .sort(
      (a, b) =>
        (a.file ?? "").localeCompare(b.file ?? "") || (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0)
    );
  if (final.some((entry) => entry.severity === "error")) {
    return fail(final);
  }

  const hash = `sha256:${createHash("sha256").update(canonicalJson(bundled.document)).digest("hex")}`;
  return finishSpec(
    {
      name: options.name ?? defaultName(absolute),
      source: label,
      hash,
      declaredVersion: version.declared,
      document: upgraded,
      diagnostics: final,
    },
    built.model
  );
};
