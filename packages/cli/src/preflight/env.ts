import { EnvError } from "@autometa/env";
import { isDiagnosticError } from "@autometa/errors";
import type { LoadedProject, ProjectDiagnostic, ProjectModel } from "@autometa/project";

import { checkNodes, inputOf, treeNodesOf } from "../env/nodes";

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
 * It never stops a run that works today: a `.env` file that does not parse, or a `requires` that names an unknown set (the
 * load reports that one too), is one AM1014 warning, and the run goes on to fail where it fails.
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
    if (error instanceof EnvError || isDiagnosticError(error)) {
      const message = typeof error.detail === "string" ? error.detail : error.message;
      return [
        {
          code: AM1014 as ProjectDiagnostic["code"],
          severity: "warning",
          message: `The preflight could not check the env of the selected nodes, so the run goes ahead without it: ${message}`,
        },
      ];
    }
    throw error;
  }
};
