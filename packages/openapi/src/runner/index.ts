import { relative, resolve, sep } from "node:path";

import { AM4411, SpecError, formatDiagnostic, type SpecDiagnostic } from "../errors";
import { checkGenerated, driftDiagnostics, generateOpenapi, writeGenerated, type Drift } from "../generate";
import { loadSpec } from "../load";

/** Where generated code goes, relative to the project root: one folder per spec. */
export const GENERATED_ROOT = "src/generated/openapi";

/** One spec as the `openapi.specs` config section writes it. */
export interface RunnerSpecConfig {
  /** The spec file, relative to the project root. */
  readonly source: string;
  /** `"warn"` loads a spec that breaks the OpenAPI schema and reports the findings as warnings. */
  readonly validate?: "error" | "warn" | undefined;
}

export interface GenerateRunOptions {
  /** The project root (the config's folder): sources and the generated folder are relative to it. */
  readonly root: string;
  /** The `openapi.specs` config section. */
  readonly specs: Readonly<Record<string, RunnerSpecConfig>>;
  /** Only these specs, by name. Default: every configured spec. */
  readonly only?: readonly string[] | undefined;
  /** Compare with the files on disk and write nothing. */
  readonly check?: boolean | undefined;
}

export interface GeneratedSpecReport {
  readonly name: string;
  readonly source: string;
  /** The generated folder, relative to the root, with `/` separators. */
  readonly dir: string;
  readonly written: readonly string[];
  readonly unchanged: readonly string[];
  readonly removed: readonly string[];
  /** In check mode: what differs. */
  readonly drift?: Drift | undefined;
}

export interface GenerateRunResult {
  /** 0, or 1 when `check` found drift. A spec that cannot be loaded throws a `SpecError` (exit 2) instead. */
  readonly exitCode: 0 | 1;
  readonly reports: readonly GeneratedSpecReport[];
  /** Warnings from loading the specs (an operation without an `operationId`, or errors a spec's `validate: "warn"` tolerates). */
  readonly warnings: readonly SpecDiagnostic[];
  /** In check mode: one `AM4410` finding per file that differs. */
  readonly findings: readonly SpecDiagnostic[];
  /** What the command prints on stdout. Warnings and findings go on stderr: `formatDiagnostic(finding, { cwd: root })`. */
  readonly lines: readonly string[];
}

const posix = (path: string): string => path.split(sep).join("/");

const count = (n: number, what: string): string[] => (n > 0 ? [`${n} ${what}`] : []);

const selectSpecs = (options: GenerateRunOptions): string[] => {
  const known = Object.keys(options.specs);
  if (known.length === 0) {
    throw new SpecError([
      {
        code: AM4411,
        severity: "error",
        message:
          'No OpenAPI specs are configured. Add `openapi: { specs: { cafe: { source: "specs/cafe.yaml" } } }` to the default config.',
      },
    ]);
  }
  const wanted = options.only ?? [];
  const unknown = wanted.filter((name) => !known.includes(name));
  if (unknown.length > 0) {
    throw new SpecError([
      {
        code: AM4411,
        severity: "error",
        message: `No OpenAPI spec named ${unknown.map((name) => `"${name}"`).join(", ")} in the config. Configured: ${known.join(", ")}.`,
      },
    ]);
  }
  return wanted.length > 0 ? known.filter((name) => wanted.includes(name)) : known;
};

/**
 * Generates the code for the configured specs under `src/generated/openapi/<name>/`, or with
 * `check` only compares it with what is on disk. A spec that cannot be loaded, an unknown name
 * or no specs at all throws a `SpecError`; drift is a result with exit code 1, not an error.
 */
export const runGenerateOpenapi = (options: GenerateRunOptions): GenerateRunResult => {
  const root = resolve(options.root);
  const reports: GeneratedSpecReport[] = [];
  const warnings: SpecDiagnostic[] = [];
  const findings: SpecDiagnostic[] = [];
  const lines: string[] = [];

  for (const name of selectSpecs(options)) {
    const config = options.specs[name] as RunnerSpecConfig;
    const spec = loadSpec(config.source, { name, cwd: root, ...(config.validate ? { validate: config.validate } : {}) });
    warnings.push(...spec.diagnostics);
    const files = generateOpenapi(spec, { root });
    const outDir = resolve(root, GENERATED_ROOT, name);
    const dir = posix(relative(root, outDir));

    if (options.check) {
      const drift = checkGenerated(files, outDir);
      findings.push(...driftDiagnostics(drift, outDir));
      reports.push({ name, source: config.source, dir, written: [], unchanged: [], removed: [], drift });
      if (drift.clean) lines.push(`${name}: ${dir} is up to date`);
    } else {
      const result = writeGenerated(files, outDir);
      reports.push({ name, source: config.source, dir, ...result });
      const parts = [...count(result.written.length, "written"), ...count(result.unchanged.length, "unchanged"), ...count(result.removed.length, "removed")];
      lines.push(`${name}: ${config.source} -> ${dir}: ${parts.join(", ")}`);
    }
  }

  return { exitCode: findings.length > 0 ? 1 : 0, reports, warnings, findings, lines };
};

/** The findings and warnings of a run as the lines the command prints on stderr. */
export const formatRunDiagnostics = (result: GenerateRunResult, root: string): string[] =>
  [...result.warnings, ...result.findings].map((entry) => formatDiagnostic(entry, { cwd: resolve(root) }));
