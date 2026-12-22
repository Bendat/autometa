/**
 * Playbook: a Feature Background and a Rule Background in a real run.
 *
 * `configs/rule-background` has one scenario under a Rule. The run is written with `--format messages`,
 * and the test reads it the way a report does, by following ids from the run back to the pickle.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { autometa } from "./support/autometa-cli";

interface Envelope {
  pickle?: { id: string; astNodeIds: string[]; steps: { id: string; text: string }[] };
  testCase?: { id: string; pickleId: string; testSteps: { id: string; pickleStepId?: string }[] };
  testStepStarted?: { testStepId: string };
  testStepFinished?: { testStepId: string; testStepResult: { status: string } };
  attachment?: { mediaType: string; testStepId?: string };
}

const CONFIG = "configs/rule-background/autometa.config.ts";
const scratch = mkdtempSync(join(tmpdir(), "autometa-rule-background-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe("a Rule's Background (standalone run, --format messages)", () => {
  it("runs after the Feature's, as steps of the scenario that own what they attach", async () => {
    const path = join(scratch, "rule-background.ndjson");
    const run = await autometa(["run", "--standalone", "-c", CONFIG, "--format", `messages:${path}`]);
    expect(run.exitCode, run.output).toBe(0);
    const envelopes = readFileSync(path, "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Envelope);

    const pickles = envelopes.flatMap((e) => (e.pickle ? [e.pickle] : []));
    // One pickle, Cucumber's own: a synthesized one has no AST node ids.
    expect(pickles.map((pickle) => pickle.astNodeIds.length > 0)).toEqual([true]);
    const testSteps = envelopes.flatMap((e) => e.testCase?.testSteps ?? []);
    /** The text of the step a test step id stands for; hooks have none. */
    const textOf = (testStepId: string | undefined) => {
      const pickleStepId = testSteps.find((step) => step.id === testStepId)?.pickleStepId;
      return pickles[0]?.steps.find((step) => step.id === pickleStepId)?.text;
    };

    const inOrder = [
      "the café is open",
      "Maya has 20 loyalty points",
      "Maya pays 5 points for an espresso",
      "Maya has 15 points left",
    ];
    const started = envelopes.flatMap((e) => textOf(e.testStepStarted?.testStepId) ?? []);
    expect(started).toEqual(inOrder);
    const finished = envelopes.flatMap((e) => {
      const text = textOf(e.testStepFinished?.testStepId);
      return text === undefined ? [] : [[text, e.testStepFinished?.testStepResult.status]];
    });
    expect(finished).toEqual(inOrder.map((text) => [text, "PASSED"]));

    const attachedTo = envelopes.flatMap((e) =>
      e.attachment?.mediaType === "application/json" ? [textOf(e.attachment.testStepId)] : []
    );
    expect(attachedTo).toEqual(["Maya has 20 loyalty points"]);
  });
});
