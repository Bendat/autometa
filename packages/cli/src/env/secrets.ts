import {
  loadEnvPool,
  registerEnvironmentSecrets,
  registerMaskNames,
  registerPoolSecrets,
  registerSecrets,
  resolveNodeEnv,
  type MaskNames,
} from "@autometa/env";
import type { LoadedProject } from "@autometa/project";

import { treeNodesOf } from "./nodes";

/**
 * Registers with the redactor everything a run of the project would mask: the process's secret-looking variables, the
 * ones `reporting.redact` lists, the names `reporting.mask` gives, and every value a node's env declares secret. For a
 * command that writes text from outside into a run's output. Every node is read, since the run may have selected any.
 */
export const registerRunSecrets = (loaded: LoadedProject, processEnv: NodeJS.ProcessEnv): void => {
  const reporting = (loaded.resolved as { reporting?: { redact?: readonly string[]; mask?: MaskNames } }).reporting;
  const pool = loadEnvPool({ root: loaded.root, environment: loaded.input.profile?.name ?? "default", processEnv });
  registerEnvironmentSecrets(processEnv);
  registerPoolSecrets(reporting?.redact ?? [], pool);
  if (reporting?.mask) {
    registerMaskNames(reporting.mask);
  }
  for (const node of treeNodesOf(loaded)?.values() ?? []) {
    if (node.env !== undefined) {
      registerSecrets(resolveNodeEnv(node.env as Parameters<typeof resolveNodeEnv>[0], pool).secrets);
    }
  }
};
