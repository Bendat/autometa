import { redact } from "@autometa/env";
import type { LoadedProject, ProjectDiagnostic, ProjectModel } from "@autometa/project";

import { NodeEnvError, checkNodes, inputOf, treeNodesOf } from "../env/nodes";

/** The diagnostic code for a preflight step that could not finish. See the error-code registry. */
const AM1014 = "AM1014";

/** The text of an error's message after its code, the pool's notes left out: a note is about a file, not about the node. */
const wordsOf = (detail: string): string =>
  detail
    .split("\n")
    .map((line, position) => (position === 0 ? line : line.trim()))
    .filter((line) => line.length > 0 && !line.startsWith("note:"))
    .join("\n");

/**
 * What the preflight says about the env of the selected nodes (D-118): one error per node that would fail, with the code and
 * the words the run gives it (AM2524 for a key that is missing or does not parse, AM2525 for a `requires` that is not met
 * under `env.onMissing: "fail"`), the node, and how many selected scenarios run on it. A node the run would skip says nothing:
 * the run reports each skip with its reason. No value is in a message.
 *
 * This is `autometa env check`'s per-node step, on the project the preflight already loaded: the files are not loaded twice.
 * It never stops a run that works today: anything unexpected (a `.env` file that does not parse, a `requires` that names an
 * unknown set, a `.narrow()` guard or validator that throws, named by its node) is one AM1014 warning that keeps the error's
 * stack as `detail`, and the run goes on to fail where it fails.
 */
export const envDiagnostics = (loaded: LoadedProject, model: ProjectModel, processEnv: NodeJS.ProcessEnv): ProjectDiagnostic[] => {
  const nodes = treeNodesOf(loaded);
  if (nodes === undefined) {
    // No suite tree: nothing declares an env or a `requires`.
    return [];
  }
  try {
    return checkNodes(model, nodes, inputOf(loaded, model, processEnv)).flatMap(({ node, outcome }): ProjectDiagnostic[] =>
      outcome === undefined || outcome.status !== "failed"
        ? []
        : [
            {
              code: outcome.code,
              severity: "error",
              message: wordsOf(typeof outcome.error.detail === "string" ? outcome.error.detail : outcome.error.message),
              node: node.node,
              scenarios: node.scenarios,
            },
          ]
    );
  } catch (error) {
    // A `.env` file that does not parse, a `requires` that names an unknown set, or a guard or validator that throws: the
    // executor fails the scenarios concerned with it, so the preflight says so and the run goes on (`--strict` stops on it).
    const said = (error as { detail?: unknown } | null)?.detail;
    const message = typeof said === "string" ? said : error instanceof Error ? error.message : String(error);
    const node = error instanceof NodeEnvError ? error.node : undefined;
    return [
      {
        code: AM1014 as ProjectDiagnostic["code"],
        severity: "warning",
        // A guard's error can quote the value it was given: masked as the run masks an error that leaves a step.
        message: redact(`The preflight could not check the env of the selected nodes, so the run goes ahead without it: ${message}`),
        ...(node !== undefined ? { node } : {}),
        ...(error instanceof Error && error.stack !== undefined ? { detail: redact(error.stack) } : {}),
      },
    ];
  }
};
