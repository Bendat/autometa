/**
 * Playbook: the HTTP exchange ledger in a real run.
 *
 * `configs/http-ledger` is a project whose steps send HTTP calls to a small service they start on a
 * local port, through a client that has the ledger plugin. The run is written with
 * `--format messages`, and each test reads `run.ndjson` the way a coverage report would: finds the
 * `http-exchange` attachments, follows them to the step they were made in, and checks them against
 * the schema `@autometa/http` publishes.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { HTTP_EXCHANGE_MEDIA_TYPE, HTTP_EXCHANGE_STRICT_SCHEMA, type HttpExchangeRecord } from "@autometa/autometa";
import { assertValidRecord, recordsOf } from "@autometa/messages/testing";
import { afterAll, describe, expect, it } from "vitest";

import { autometa } from "./support/autometa-cli";

interface Envelope {
  pickle?: { id: string; name: string; steps: { id: string; text: string }[] };
  testCase?: { id: string; pickleId: string; testSteps: { id: string; pickleStepId?: string }[] };
  testCaseStarted?: { id: string; testCaseId: string; attempt?: number };
  attachment?: { mediaType: string; body: string; contentEncoding?: string; testStepId?: string; testCaseStartedId?: string };
}

const CONFIG = "configs/http-ledger/autometa.config.ts";
const RETRY_CONFIG = "configs/http-ledger-retries/autometa.config.ts";
const scratch = mkdtempSync(join(tmpdir(), "autometa-http-ledger-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function read(path: string): Envelope[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Envelope);
}

/** The text and scenario of the step an attachment was made in, found by following ids. */
function stepOf(envelopes: Envelope[], found: { testStepId?: string | undefined; testCaseStartedId?: string | undefined }) {
  const pickles = new Map(envelopes.flatMap((e) => (e.pickle ? [[e.pickle.id, e.pickle] as const] : [])));
  const testCases = new Map(envelopes.flatMap((e) => (e.testCase ? [[e.testCase.id, e.testCase] as const] : [])));
  const started = envelopes.find((e) => e.testCaseStarted?.id === found.testCaseStartedId)?.testCaseStarted;
  const testCase = started && testCases.get(started.testCaseId);
  const pickle = testCase && pickles.get(testCase.pickleId);
  const testStep = testCase?.testSteps.find((candidate) => candidate.id === found.testStepId);
  const pickleStep = pickle?.steps.find((candidate) => candidate.id === testStep?.pickleStepId);
  return { scenario: pickle?.name, step: pickleStep?.text };
}

describe("the HTTP exchange ledger (standalone run, --format messages)", () => {
  it("attaches one schema-valid exchange record to the step that made the call", async () => {
    const path = join(scratch, "ledger.ndjson");
    const run = await autometa(["run", "--standalone", "-c", CONFIG, "--format", `messages:${path}`]);

    expect(run.exitCode, run.output).toBe(0);
    const envelopes = read(path);
    const found = recordsOf<HttpExchangeRecord>(envelopes, HTTP_EXCHANGE_MEDIA_TYPE);
    expect(found).toHaveLength(2);
    for (const { record } of found) {
      assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, record);
    }

    const [single] = found;
    expect(single?.record).toEqual({
      version: 1,
      method: "GET",
      match: "undocumented",
      status: 200,
      durationMs: expect.any(Number),
      attempts: 1,
      params: { query: ["size"], header: ["authorization"] },
      step: {
        id: expect.any(String),
        keyword: "When",
        text: "I ask the menu service for the espresso price",
      },
      // The shape of the service's answer, `{ item, price }`: names and types, no value.
      fields: ["item:string", "price:number"],
    });

    // The attachment sits on that step in the stream, which is where a reader finds it.
    expect(stepOf(envelopes, single as { testStepId?: string; testCaseStartedId?: string })).toEqual({
      scenario: "A price lookup is recorded on the step that made it",
      step: "I ask the menu service for the espresso price",
    });
  });

  it("records a retried call as one record with its attempts", async () => {
    const path = join(scratch, "retry.ndjson");
    const run = await autometa(["run", "--standalone", "-c", CONFIG, "--format", `messages:${path}`]);
    expect(run.exitCode, run.output).toBe(0);
    const envelopes = read(path);

    const retried = recordsOf<HttpExchangeRecord>(envelopes, HTTP_EXCHANGE_MEDIA_TYPE).find(
      ({ record }) => record.attempts > 1
    );

    expect(retried?.record).toMatchObject({ method: "GET", status: 200, attempts: 2 });
    expect(stepOf(envelopes, retried ?? {})).toEqual({
      scenario: "A lookup that needed a retry is one record with two attempts",
      step: "I ask the menu service for the espresso price, retrying once",
    });
  });

  it("never writes a header, query or body value into the stream", async () => {
    const path = join(scratch, "values.ndjson");
    const run = await autometa(["run", "--standalone", "-c", CONFIG, "--format", `messages:${path}`]);
    expect(run.exitCode, run.output).toBe(0);

    const stream = readFileSync(path, "utf8");

    // The steps send these values and the service answers with a price; none belongs in a record.
    expect(stream).not.toContain("barista-secret-7421");
    expect(stream).not.toContain("Bearer");
    // Compared without `durationMs`, a timing that can be any number, such as 2.8.
    const records = recordsOf<HttpExchangeRecord>(read(path), HTTP_EXCHANGE_MEDIA_TYPE).map(({ record }) => {
      const { durationMs: _durationMs, ...rest } = record;
      return JSON.stringify(rest);
    });
    expect(records).toHaveLength(2);
    for (const text of records) {
      expect(text).not.toContain("small");
      expect(text).not.toContain("2.8");
      expect(text).not.toContain("127.0.0.1");
    }
  });

  it("leaves the stream without exchange records when the client has no ledger: other projects are unchanged", async () => {
    const path = join(scratch, "plain.ndjson");
    const run = await autometa(["run", "--standalone", "--tags", "@smoke", "--format", `messages:${path}`]);

    expect(run.exitCode, run.output).toBe(0);
    expect(recordsOf(read(path), HTTP_EXCHANGE_MEDIA_TYPE)).toEqual([]);
  });
});

describe("the HTTP exchange ledger of a retried scenario (standalone run, --format messages)", () => {
  it("starts the second attempt empty, and still attaches the calls of both attempts", async () => {
    const path = join(scratch, "attempts.ndjson");
    // The scenario's steps assert that the ledger holds exactly 1 exchange and finds this attempt's call, in each
    // attempt. The first attempt fails at its last step, so a second runs: it passes only when the first attempt's
    // call is not in its ledger.
    const run = await autometa(["run", "--standalone", "-c", RETRY_CONFIG, "--format", `messages:${path}`]);

    expect(run.exitCode, run.output).toBe(0);
    const envelopes = read(path);
    const attempts = envelopes.flatMap((e) => (e.testCaseStarted ? [e.testCaseStarted.attempt ?? 0] : []));
    expect(attempts).toEqual([0, 1]);
    // The report (and OpenAPI coverage, which reads it) holds the call of every attempt.
    expect(recordsOf<HttpExchangeRecord>(envelopes, HTTP_EXCHANGE_MEDIA_TYPE)).toHaveLength(2);
  });
});
