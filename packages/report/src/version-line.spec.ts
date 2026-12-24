// The Environment names the release the run used, and the CLI's version beside it when they are told apart.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { RUN_MEDIA_TYPE } from "@autometa/messages";
import type { Envelope } from "@cucumber/messages";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fixtureEnvelopes } from "./__tests__/helpers.js";
import { manualScheduler, openReport } from "./__tests__/open.js";

const RUN = "all-features";

/** The fixture run as a release writes it: `meta` names the release, and the run record the CLI. */
const released = (): Envelope[] =>
  fixtureEnvelopes(`${RUN}.ndjson`).flatMap((envelope): Envelope[] => {
    if (envelope.meta) {
      return [{ meta: { ...envelope.meta, implementation: { name: "autometa", version: "2.0.0" } } }];
    }
    const started = envelope.testRunStarted;
    return started
      ? [
          envelope,
          {
            attachment: {
              mediaType: RUN_MEDIA_TYPE,
              contentEncoding: "IDENTITY",
              testRunStartedId: started.id,
              body: JSON.stringify({ version: 1, environment: "ci", cli: "1.9.0" }),
            },
          } as unknown as Envelope,
        ]
      : [envelope];
  });

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "report-version-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("the version line", () => {
  it("shows the release, with the CLI beside it", async () => {
    const scheduler = manualScheduler();
    const document = await openReport(dir, RUN, "", released(), {}, scheduler);
    [...document.querySelectorAll<HTMLElement>(".disc-btn")].find((each) => each.textContent?.includes("About this run"))?.click();
    await scheduler.flush();

    expect(document.getElementById("app")?.textContent).toContain("autometa 2.0.0, cli 1.9.0");
  });
});
