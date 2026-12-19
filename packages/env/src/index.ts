// @autometa/env: typed, module-aware environment variables. Pure: nothing here imports the runner.
export type * from "./types";

export { e } from "./vars";
export { defineEnv, deriveEnv, describeShape, EMPTY_ENV, isEnvSchema } from "./schema";
export type { DerivedEnv, EnvKeyMeta, SchemaValue } from "./schema";
export { EnvError, invalidEnv } from "./errors";
export type { EnvErrorCode } from "./errors";
export { parseDotenv } from "./dotenv";
export type { DotenvEntry } from "./dotenv";
export { DEFAULT_ENV_FILES, envProblem, loadEnvPool, resolveNodeEnv } from "./resolve";
export type { EnvPool, EnvSource, EnvSourceOptions, ResolvedNodeEnv } from "./resolve";
export { describeRequirement, evaluateRequirement, isRequirement, requirementKeys } from "./requirements";
export type { Requirement } from "./requirements";
export {
  ENV_NAME_PATTERN,
  MIN_ENV_SECRET_LENGTH,
  registerEnvironmentSecrets,
  registerNamedSecrets,
  registerPoolSecrets,
  secretsFromEnvironment,
} from "./process-secrets";
export { clearSecrets, maskOf, MIN_SECRET_LENGTH, SHORT_SECRET_CODE, redact, redactBytes, redactError, registerSecrets } from "./redact";
export type { RedactErrorOptions } from "./redact";
export { clearMaskNames, registerMaskNames, registeredMaskNames } from "./mask-names";
export type { MaskNames, RegisteredMaskNames } from "./mask-names";
export {
  RUN_ID_ENV,
  RUN_IDENTITY_ERROR_CODE,
  WORKER_ENV,
  clearRunIdentity,
  isRunId,
  newRunId,
  runIdentity,
  ownsWorkerNumber,
  runIdentityEnv,
  setRunIdentity,
  shareRunId,
} from "./run-identity";
export type { RunIdentity } from "./run-identity";
