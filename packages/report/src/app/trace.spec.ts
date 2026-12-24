import { describe, expect, it } from "vitest";

import type { Attachment, Scenario } from "../model/types.js";
import { HTTP_EXCHANGE_MEDIA_TYPE } from "./media-types.js";
import { scenarioTraceIds, traceHref } from "./trace.js";

const ID = "0af7651916cd43dd8448eb211c80319c";
const LINK = "https://traces.example/trace/{traceId}";

describe("traceHref", () => {
  it("puts the trace id in the link", () => {
    expect(traceHref(LINK, ID)).toBe(`https://traces.example/trace/${ID}`);
  });

  it.each([
    ["no link", undefined, ID],
    ["a script address", "javascript:alert('{traceId}')", ID],
    ["a link with no place for the id", "https://traces.example/", ID],
    ["an id that is not a trace id", LINK, "../../admin"],
  ])("makes none for %s", (_, link, traceId) => {
    expect(traceHref(link, traceId)).toBeUndefined();
  });
});

describe("scenarioTraceIds", () => {
  const exchange = (traceId?: string): Attachment =>
    ({
      mediaType: HTTP_EXCHANGE_MEDIA_TYPE,
      body: JSON.stringify(traceId === undefined ? {} : { trace: { traceId } }),
    } as Attachment);
  const part = (...attachments: string[]) => ({ attachments });

  it("reads each id once, in the order the hooks and steps sent them", () => {
    const attachments = { a: exchange("after"), b: exchange("before"), c: exchange("step"), d: exchange("step"), e: exchange() };
    const scenario = {
      ...part(),
      steps: [part("c", "e"), part("d", "missing")],
      hooks: [
        { type: "after", ...part("a") },
        { type: "before", ...part("b") },
      ],
    } as unknown as Scenario;
    expect(scenarioTraceIds(scenario, attachments)).toEqual(["before", "step", "after"]);
  });
});
