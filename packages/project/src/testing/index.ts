/**
 * The conformance kit for a host's adapter. No compatibility promise: it may change in any release.
 *
 * @packageDocumentation
 */
export {
  checkModel,
  checkPlan,
  checkRun,
  judgeRun,
  renderParityTable,
  summarizeModel,
  summarizePlan,
  type ModelSummary,
} from "./check";
export { materializeProject } from "./materialize";
export { CONFORMANCE_ENV, conformanceProjects, selectConformanceProjects, standaloneConformanceProjects } from "./projects";
export type {
  ConformanceGroup,
  ConformanceProject,
  ExpectedModel,
  ExpectedPlan,
  ExpectedScenario,
  HostName,
  HostRun,
  ParityCell,
} from "./types";
