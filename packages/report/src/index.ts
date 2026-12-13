export {
  DATA_MARKER,
  buildReport,
  checkAccent,
  jsonForScript,
  readCoverageDocs,
  readMessages,
  readReport,
  renderReport,
  type BuildReportOptions,
  type BuildReportResult,
} from "./build.js";
export {
  AM3401,
  AM3402,
  AM3403,
  AM3404,
  AM3405,
  AM3406,
  ReportError,
} from "./errors.js";
export { REPORT_ACCENTS, type ReportAccent } from "@autometa/config";
export { readReportAccent, type ReportAccentOptions } from "./config.js";
export {
  COVERAGE_VERSION,
  readCoverage,
  type AmbiguousFinding,
  type CoverageDoc,
  type CoverageFinding,
  type CoverageGate,
  type CoverageMeasure,
  type CoverageSkipped,
  type OperationCoverage,
  type OperationState,
  type ScenarioRef,
  type StatusCoverage,
  type UndeclaredStatus,
  type UndeclaredStatusFinding,
  type UndocumentedFinding,
} from "./model/coverage.js";
export { RunReader, readRun } from "./model/ingest.js";
export {
  applyProject,
  projectFromList,
  type NodeInput,
  type ProjectInput,
} from "./model/project.js";
export {
  NO_VERDICT_STATUSES,
  SCENARIO_STATUSES,
  failsRun,
  type Attachment,
  type FeatureInfo,
  type HookRes,
  type NodeInfo,
  type Outcome,
  type ReportConfig,
  type ReportData,
  type Run,
  type RunProblem,
  type Scenario,
  type ScenarioMark,
  type ScenarioStatus,
  type Status,
  type StepRes,
  type TreeNode,
} from "./model/types.js";
