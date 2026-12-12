import { relative } from "node:path";

import { ProjectError, type ProjectDiagnostic } from "@autometa/project";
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
    ...(detail !== undefined || diagnostic.key !== undefined || diagnostic.suggestion !== undefined
      ? {
          details: {
            ...(detail !== undefined ? { detail } : {}),
            ...(diagnostic.key !== undefined ? { key: diagnostic.key } : {}),
            ...(diagnostic.suggestion !== undefined ? { suggestion: diagnostic.suggestion } : {}),
          },
        }
      : {}),
  };
};

/** The findings a thrown error stands for, with the exit code it carries, when it is one a command reports (a project, config, selection or load error). */
export const thrownDiagnostics = (
  error: unknown
): { readonly diagnostics: ProjectDiagnostic[]; readonly exitCode: number } | undefined => {
  if (ProjectError.isProjectError(error)) {
    return { diagnostics: [...error.diagnostics], exitCode: error.exitCode };
  }
  const code = (error as { code?: unknown } | null | undefined)?.code;
  const exitCode = (error as { exitCode?: unknown } | null | undefined)?.exitCode;
  if (error instanceof Error && typeof code === "string" && typeof exitCode === "number") {
    // `AM1206 error: ...` and `AM1005 ...` prefixes are the CLI's own; the code is carried separately.
    const prefixes = [`${code} error: `, `${code} `];
    const prefix = prefixes.find((candidate) => error.message.startsWith(candidate));
    const message = prefix === undefined ? error.message : error.message.slice(prefix.length);
    return { diagnostics: [{ code: code as ProjectDiagnostic["code"], severity: "error", message }], exitCode };
  }
  return undefined;
};
