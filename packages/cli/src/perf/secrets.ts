import { dirname } from "node:path";

import type { ExecutorConfig } from "@autometa/config";
import { loadEnvPool, registerMaskNames, registerPoolSecrets } from "@autometa/env";

/** The secrets a load's output is masked with: what `reporting.redact` and `reporting.mask` name. Each process registers its own. */
export function registerLoadSecrets(executorConfig: Pick<ExecutorConfig, "reporting">, configPath: string, environment: string): void {
  const redactNames = executorConfig.reporting?.redact ?? [];
  if (redactNames.length > 0) {
    registerPoolSecrets(redactNames, loadEnvPool({ root: dirname(configPath), environment }));
  }
  if (executorConfig.reporting?.mask) {
    registerMaskNames(executorConfig.reporting.mask);
  }
}
