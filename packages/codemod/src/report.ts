import type { CodemodResult } from "./types";

/** Exit codes, from the shared table in D-33. */
export const EXIT = {
  ok: 0,
  usage: 2,
  load: 3,
  /** Leftovers found under `--strict` (D-33: diagnostics under --strict). */
  leftovers: 4,
} as const;

export function formatText(result: CodemodResult, dryRun: boolean): string {
  const lines: string[] = [];
  const changed = result.files.filter((file) => file.changed);
  const verb = dryRun ? "would change" : "changed";
  lines.push(
    `Rules: ${result.rules.join(", ")}`,
    `Scanned ${result.files.length} file(s), ${verb} ${changed.length}.`
  );
  for (const file of changed) lines.push(`  ${file.path}`);

  if (result.leftovers.length === 0) {
    lines.push("", "Leftovers: none.");
  } else {
    lines.push("", `Leftovers: ${result.leftovers.length} site(s) need a manual change.`);
    for (const item of result.leftovers) {
      lines.push(
        `  ${item.file}:${item.line}:${item.column}  ${item.code}  [${item.rule}]  ${item.message}`
      );
    }
  }
  return lines.join("\n") + "\n";
}

export function formatJson(result: CodemodResult, dryRun: boolean): string {
  return (
    JSON.stringify(
      {
        dryRun,
        rules: result.rules,
        scanned: result.files.length,
        changed: result.files.filter((file) => file.changed).map((file) => file.path),
        leftovers: result.leftovers,
        ...(dryRun ? { diff: result.diff } : {}),
      },
      null,
      2
    ) + "\n"
  );
}
