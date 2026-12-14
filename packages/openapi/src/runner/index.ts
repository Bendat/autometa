import { relative, resolve, sep } from "node:path";

import { AM4411, AM4417, SpecError, formatDiagnostic, type SpecDiagnostic } from "../errors";
import {
  checkGenerated,
  driftDiagnostics,
  foreignDiagnostics,
  generateOpenapi,
  writeGenerated,
  type Drift,
} from "../generate";
import type { GeneratedFile } from "../generate/emit";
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
  /**
   * The package the generated files import from, as `generateOpenapi`'s `runtimeImport`. Default:
   * `@autometa/openapi`. With `check`, the files are compared with what this source would write.
   */
  readonly runtimeImport?: string | undefined;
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

/**
 * What a filesystem makes of a folder name: Windows and macOS compare names without regard to
 * case, and Windows drops trailing dots. Two spec names with the same key share one folder.
 */
const folderKey = (name: string): string => {
  let end = name.length;
  while (end > 0 && name[end - 1] === ".") end -= 1;
  return name.slice(0, end).toLowerCase();
};

const rejectSharedFolders = (names: readonly string[]): void => {
  const seen = new Map<string, string>();
  const findings: SpecDiagnostic[] = [];
  for (const name of names) {
    const key = folderKey(name);
    const first = seen.get(key);
    if (first === undefined) seen.set(key, name);
    else
      findings.push({
        code: AM4417,
        severity: "error",
        message: `The specs "${first}" and "${name}" would generate into the same folder on a case-insensitive filesystem (${GENERATED_ROOT}/${key}). Give them names that differ by more than case.`,
      });
  }
  if (findings.length > 0) throw new SpecError(findings);
};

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
  rejectSharedFolders(known);
  return wanted.length > 0 ? known.filter((name) => wanted.includes(name)) : known;
};

/**
 * Generates the code for the configured specs under `src/generated/openapi/<name>/`, or with
 * `check` only compares it with what is on disk. A spec that cannot be loaded, an unknown name
 * or no specs at all throws a `SpecError`; drift is a result with exit code 1, not an error.
 */
export const runGenerateOpenapi = async (options: GenerateRunOptions): Promise<GenerateRunResult> => {
  const root = resolve(options.root);
  const reports: GeneratedSpecReport[] = [];
  const warnings: SpecDiagnostic[] = [];
  const findings: SpecDiagnostic[] = [];
  const lines: string[] = [];

  const pending: { name: string; config: RunnerSpecConfig; files: GeneratedFile[]; outDir: string; dir: string }[] = [];
  for (const name of selectSpecs(options)) {
    const config = options.specs[name] as RunnerSpecConfig;
    const spec = await loadSpec(config.source, { name, cwd: root, ...(config.validate ? { validate: config.validate } : {}) });
    warnings.push(...spec.diagnostics);
    const files = generateOpenapi(spec, { root, ...(options.runtimeImport ? { runtimeImport: options.runtimeImport } : {}) });
    const outDir = resolve(root, GENERATED_ROOT, name);
    pending.push({ name, config, files, outDir, dir: posix(relative(root, outDir)) });
  }

  if (options.check) {
    for (const { name, config, files, outDir, dir } of pending) {
      const drift = checkGenerated(files, outDir);
      findings.push(...driftDiagnostics(drift, outDir));
      reports.push({ name, source: config.source, dir, written: [], unchanged: [], removed: [], drift });
      if (drift.clean) lines.push(`${name}: ${dir} is up to date`);
    }
  } else {
    // Every folder is checked before the first write: a hand-written file in any of them stops the run with nothing written.
    const blocked = pending.flatMap(({ files, outDir }) => foreignDiagnostics(checkGenerated(files, outDir), outDir));
    if (blocked.length > 0) throw new SpecError(blocked, { cwd: root });
    for (const { name, config, files, outDir, dir } of pending) {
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

export {
  GATE_EXIT_CODE,
  HTTP_EXCHANGE_MEDIA_TYPE,
  formatCoverageDiagnostics,
  parseGate,
  readExchanges,
  runCoverageOpenapi,
  type CoverageRunOptions,
  type CoverageRunResult,
  type CoverageSpecResult,
} from "./coverage";
