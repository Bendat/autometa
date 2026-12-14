import { relative } from "node:path";

import { isDiagnosticError } from "@autometa/errors";
import type { ProjectDiagnostic } from "@autometa/project";
import { toPosix } from "@autometa/project/pure";

import type { RawDiagnostic } from "./document";

/** The first line of a message, trimmed, and the rest of it. */
export const firstLine = (text: string): { readonly line: string; readonly rest: string } => {
  const [line = "", ...rest] = text.split("\n");
  return { line: line.trim(), rest: rest.join("\n").trim() };
};

/** A path for a person: relative to the project root, forward slashes. An absolute path outside the root is kept. */
export const projectPath = (root: string | undefined, file: string): string => {
  if (root === undefined) {
    return toPosix(file);
  }
  const path = relative(root, file);
  return path.length > 0 && !path.startsWith("..") ? toPosix(path) : toPosix(file);
};

/** Text without the project's absolute folder, so a document names the same files on every machine (best effort: stack frames included). */
export const scrub = (text: string, root: string | undefined): string => {
  if (root === undefined) {
    return text;
  }
  let result = text;
  for (const form of new Set([root, toPosix(root)])) {
    result = result.split(`${form}/`).join("").split(`${form}\\`).join("");
  }
  return result;
};

/** A project finding as a document diagnostic: one-line message, location relative to the root, the rest in `details`. */
export const fromProjectDiagnostic = (diagnostic: ProjectDiagnostic, root: string | undefined): RawDiagnostic => {
  const { line, rest } = firstLine(scrub(diagnostic.message, root));
  const file = diagnostic.file ?? diagnostic.uri ?? (diagnostic.configPath !== undefined ? projectPath(root, diagnostic.configPath) : undefined);
  const detail = diagnostic.detail !== undefined ? scrub(diagnostic.detail, root) : rest.length > 0 ? rest : undefined;
  return {
    code: diagnostic.code,
    severity: diagnostic.severity === "error" ? "error" : "warning",
    message: line,
    ...(file !== undefined ? { location: { file, ...(diagnostic.line !== undefined ? { line: diagnostic.line } : {}) } } : {}),
    ...(diagnostic.node !== undefined ? { scope: diagnostic.node } : {}),
    ...(detail !== undefined ||
    diagnostic.key !== undefined ||
    diagnostic.suggestion !== undefined ||
    diagnostic.entry !== undefined ||
    diagnostic.loading === true
      ? {
          details: {
            ...(diagnostic.loading === true ? { loading: true } : {}),
            ...(detail !== undefined ? { detail } : {}),
            ...(diagnostic.key !== undefined ? { key: diagnostic.key } : {}),
            ...(diagnostic.suggestion !== undefined ? { suggestion: diagnostic.suggestion } : {}),
            // The quarantine file's entry (AM7001 to AM7004): its index in `entries`.
            ...(diagnostic.entry !== undefined ? { entry: diagnostic.entry } : {}),
          },
        }
      : {}),
  };
};

/** What a coded error that is not a `DiagnosticError` (it has a `code` and no `detail`) says, without its own code in front of it. */
const messageWithoutCode = (code: string, message: string): string => {
  const prefix = [`${code} error: `, `${code}: `, `${code} `].find((candidate) => message.startsWith(candidate));
  return prefix === undefined ? message : message.slice(prefix.length);
};

/**
 * The findings a thrown error stands for, with the exit code it carries, when it is one a command reports (a project,
 * config, selection or load error): a diagnostic that stops a command, which is one with an exit code. An error with
 * `diagnostics` stands for each of them; any other for one finding, its `code` and `detail`.
 */
export const thrownDiagnostics = (
  error: unknown
): { readonly diagnostics: ProjectDiagnostic[]; readonly exitCode: number } | undefined => {
  if (!isDiagnosticError(error)) {
    return undefined;
  }
  const exitCode = error.exitCode;
  if (typeof exitCode !== "number") {
    return undefined;
  }
  if (Array.isArray(error.diagnostics) && error.diagnostics.length > 0) {
    return { diagnostics: [...(error.diagnostics as readonly ProjectDiagnostic[])], exitCode };
  }
  const message = typeof error.detail === "string" ? error.detail : messageWithoutCode(error.code, error.message);
  return { diagnostics: [{ code: error.code as ProjectDiagnostic["code"], severity: "error", message }], exitCode };
};
