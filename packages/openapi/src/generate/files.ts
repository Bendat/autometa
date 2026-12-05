import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { AM4410, type SpecDiagnostic } from "../errors";

import { GENERATED_MARKER, type GeneratedFile } from "./emit";

/** What differs between the generated files and the folder. */
export interface Drift {
  /** Files that should exist and do not. */
  readonly missing: readonly string[];
  /** Files whose text differs from what the spec produces now. */
  readonly changed: readonly string[];
  /** Generated files in the folder that the spec no longer produces. */
  readonly stale: readonly string[];
  readonly clean: boolean;
}

const startsGenerated = (file: string): boolean => {
  const [firstLine = ""] = readFileSync(file, "utf8").split("\n", 1);
  return firstLine.includes(GENERATED_MARKER);
};

/** The `.ts` files in a folder that the generator wrote earlier: the ones that start with its marker. */
const generatedIn = (outDir: string): string[] =>
  existsSync(outDir)
    ? readdirSync(outDir)
        .filter((name) => name.endsWith(".ts") && startsGenerated(join(outDir, name)))
        .sort()
    : [];

/** Compares what the generator produces with what is on disk, and writes nothing. This is `--check`. */
export const checkGenerated = (files: readonly GeneratedFile[], outDir: string): Drift => {
  const missing: string[] = [];
  const changed: string[] = [];
  for (const file of files) {
    const path = join(outDir, file.path);
    if (!existsSync(path)) missing.push(file.path);
    else if (readFileSync(path, "utf8") !== file.content) changed.push(file.path);
  }
  const wanted = new Set(files.map((file) => file.path));
  const stale = generatedIn(outDir).filter((name) => !wanted.has(name));
  return { missing, changed, stale, clean: missing.length + changed.length + stale.length === 0 };
};

export interface WriteResult {
  readonly written: readonly string[];
  readonly unchanged: readonly string[];
  /** Generated files the spec no longer produces, deleted. */
  readonly removed: readonly string[];
}

/**
 * Writes the files into the folder, and deletes generated files the spec no longer produces. A file
 * that does not start with the generator's marker is never touched, so hand-written code can
 * live beside the generated code.
 */
export const writeGenerated = (files: readonly GeneratedFile[], outDir: string): WriteResult => {
  mkdirSync(outDir, { recursive: true });
  const drift = checkGenerated(files, outDir);
  const written: string[] = [];
  const unchanged: string[] = [];
  for (const file of files) {
    if (drift.missing.includes(file.path) || drift.changed.includes(file.path)) {
      writeFileSync(join(outDir, file.path), file.content);
      written.push(file.path);
    } else {
      unchanged.push(file.path);
    }
  }
  for (const name of drift.stale) rmSync(join(outDir, name));
  return { written, unchanged, removed: drift.stale };
};

/** Drift as findings (AM4410), one per file, for a command to print. The command exits with 1. */
export const driftDiagnostics = (drift: Drift, outDir: string, command = "pnpm exec autometa generate openapi"): SpecDiagnostic[] => {
  const entry = (name: string, what: string, action: string): SpecDiagnostic => ({
    code: AM4410,
    severity: "error",
    message: `This generated file ${what}. Run "${command}" to ${action} it.`,
    file: join(outDir, name),
  });
  return [
    ...drift.missing.map((name) => entry(name, "has not been written yet", "create")),
    ...drift.changed.map((name) => entry(name, "is out of date with the spec", "update")),
    ...drift.stale.map((name) => entry(name, "is left over: the spec no longer produces it", "remove")),
  ];
};
