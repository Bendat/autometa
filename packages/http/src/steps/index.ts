export {
  defineHttpSteps,
  httpOutcomeSteps,
  type ActionDef,
  type ActionKeyword,
  type BodyTemplate,
  type CheckContext,
  type CheckDef,
  type ClientNeed,
  type ClientsNeed,
  type DefineAnchoredHttpStepsConfig,
  type DefineHttpStepsConfig,
  type EscapeWorldContext,
  type HttpClientChoice,
  type HttpSpecRef,
  type HttpStepsPack,
  type HttpStepsWithOptions,
  type RequestTarget,
  type ResponseMap,
} from "./define-http-steps";
export { HttpStepsError, type HttpStepsErrorCode } from "./errors";
export type { PlaceholderFunction, PlaceholderFunctions } from "./functions";
// `absent`: a placeholder function that answers with it leaves the key out of the request (`#notpresent` says the same
// in a feature). It is the value `@autometa/gherkin` reads `#notpresent` as in a table cell of type `json`, too.
export { absent, isAbsent, type Absent } from "@autometa/gherkin";
export {
  httpSteps,
  type HttpStepsOptions,
  type TechnicalHttpStepsPack,
} from "./http-steps";
export {
  parseStatusInput,
  statusCodeParam,
  type ParsedStatus,
  type StatusClass,
  type StatusInput,
} from "./status";
export type { TableConfig } from "./tables";
