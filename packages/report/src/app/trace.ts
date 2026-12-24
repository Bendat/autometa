import type { Attachment, Scenario } from "../model/types.js";
import { HTTP_EXCHANGE_MEDIA_TYPE } from "./media-types.js";
import { textOf } from "./text.js";

const TRACE_ID = /^[0-9a-f]{32}$/;

/**
 * The address of a trace in the backend `tracing.link` names, or `undefined`. The link and the id both come from the
 * stream, so only an `http` or `https` address and a well-formed id make a link.
 */
export const traceHref = (link: string | undefined, traceId: string): string | undefined =>
  link !== undefined && /^https?:\/\//i.test(link) && link.includes("{traceId}") && TRACE_ID.test(traceId)
    ? link.split("{traceId}").join(traceId)
    : undefined;

const traceIdOf = (attachment: Attachment | undefined): string | undefined => {
  if (attachment?.mediaType !== HTTP_EXCHANGE_MEDIA_TYPE) {
    return undefined;
  }
  try {
    const record = JSON.parse(textOf(attachment)) as { trace?: { traceId?: unknown } } | null;
    return typeof record?.trace?.traceId === "string" ? record.trace.traceId : undefined;
  } catch {
    return undefined;
  }
};

/** The trace ids of a scenario's recorded HTTP exchanges, each once, in the order they were first sent. */
export const scenarioTraceIds = (
  scenario: Pick<Scenario, "attachments" | "steps" | "hooks">,
  attachments: Readonly<Record<string, Attachment>>
): string[] => {
  const before = scenario.hooks.filter((hook) => hook.type === "before");
  const after = scenario.hooks.filter((hook) => hook.type === "after");
  const ids = [...before, ...scenario.steps, ...after, scenario].flatMap((part) => part.attachments);
  const found = ids.map((id) => traceIdOf(attachments[id])).filter((id): id is string => id !== undefined);
  return [...new Set(found)];
};
