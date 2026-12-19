/* eslint-disable turbo/no-undeclared-env-vars -- the host variables a worker is given are set by the host at run time, not build inputs */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  RUN_ID_ENV,
  WORKER_ENV,
  clearRunIdentity,
  isRunId,
  ownsWorkerNumber,
  newRunId,
  runIdentity,
  runIdentityEnv,
  setRunIdentity,
  shareRunId,
} from "../run-identity";

/**
 * The identity of a run (U1): the run's id, one for every process of the run, and the number of the process.
 */
describe("a run id", () => {
  it("is at least 64 bits of randomness, in lower-case letters and digits, safe in a URL and a key", () => {
    const seen = new Set<string>();
    for (let index = 0; index < 2000; index += 1) {
      const id = newRunId();
      expect(id).toMatch(/^[0-9a-z]{13}$/u);
      expect(isRunId(id)).toBe(true);
      seen.add(id);
    }
    expect(seen.size).toBe(2000);
    // 36^13 is more than 2^64.
    expect(36n ** 13n > 2n ** 64n).toBe(true);
  });

  it("is read back by isRunId: lower-case letters and digits, 8 to 32 of them", () => {
    expect(isRunId("a1b2c3d4")).toBe(true);
    expect(isRunId("a1b2c3d")).toBe(false);
    expect(isRunId("A1B2C3D4E5")).toBe(false);
    expect(isRunId("a1b2c3d4-e5")).toBe(false);
    expect(isRunId("x".repeat(33))).toBe(false);
    expect(isRunId(undefined)).toBe(false);
    expect(isRunId(12345678)).toBe(false);
  });
});

describe("the identity of this process", () => {
  const saved: Record<string, string | undefined> = {};
  const KEYS = [RUN_ID_ENV, WORKER_ENV, "TEST_WORKER_INDEX", "VITEST_WORKER_ID", "JEST_WORKER_ID"];

  beforeEach(() => {
    for (const key of KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    clearRunIdentity();
  });

  afterEach(() => {
    for (const key of KEYS) {
      if (saved[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = saved[key];
      }
    }
    clearRunIdentity();
  });

  it("is a random id and worker 0 when nothing shared one, and the same on every read", () => {
    const first = runIdentity();
    expect(first.worker).toBe(0);
    expect(isRunId(first.id)).toBe(true);
    expect(runIdentity()).toEqual(first);
  });

  it("is frozen", () => {
    expect(Object.isFrozen(runIdentity())).toBe(true);
  });

  it("reads the id that the environment shares", () => {
    process.env[RUN_ID_ENV] = "abc123def456";
    expect(runIdentity().id).toBe("abc123def456");
  });

  it("reads the worker from AUTOMETA_WORKER first, then from what each host sets", () => {
    process.env["JEST_WORKER_ID"] = "4";
    expect(runIdentity().worker).toBe(4);
    process.env["VITEST_WORKER_ID"] = "7";
    expect(runIdentity().worker).toBe(7);
    process.env["TEST_WORKER_INDEX"] = "2";
    expect(runIdentity().worker).toBe(2);
    process.env[WORKER_ENV] = "9";
    expect(runIdentity().worker).toBe(9);
  });

  it("refuses an id that is not a run id, and a worker that is not a whole number, with AM2537", () => {
    process.env[RUN_ID_ENV] = "Not A Run Id";
    expect(() => runIdentity()).toThrow(/AM2537.*AUTOMETA_RUN_ID/u);
    delete process.env[RUN_ID_ENV];
    process.env[WORKER_ENV] = "two";
    expect(() => runIdentity()).toThrow(/AM2537.*AUTOMETA_WORKER/u);
    process.env[WORKER_ENV] = "-1";
    expect(() => runIdentity()).toThrow(/AM2537/u);
  });

  it("is what setRunIdentity says, whatever the environment holds", () => {
    process.env[RUN_ID_ENV] = "abc123def456";
    process.env[WORKER_ENV] = "3";
    setRunIdentity({ id: "zzzzzzzz1234", worker: 0 });
    expect(runIdentity()).toEqual({ id: "zzzzzzzz1234", worker: 0 });
    clearRunIdentity();
    expect(runIdentity()).toEqual({ id: "abc123def456", worker: 3 });
  });

  it("refuses to be set to something that is not an identity", () => {
    expect(() => setRunIdentity({ id: "no", worker: 0 })).toThrow(/AM2537/u);
    expect(() => setRunIdentity({ id: "abc123def456", worker: 1.5 })).toThrow(/AM2537/u);
  });

  it("shares an id with the processes it starts: shareRunId puts one in the environment and keeps one that is there", () => {
    const env: Record<string, string | undefined> = {};
    const made = shareRunId(env);
    expect(env[RUN_ID_ENV]).toBe(made);
    expect(shareRunId(env)).toBe(made);
    const given: Record<string, string | undefined> = { [RUN_ID_ENV]: "keepme12345" };
    expect(shareRunId(given)).toBe("keepme12345");
    expect(() => shareRunId({ [RUN_ID_ENV]: "No!" })).toThrow(/AM2537/u);
  });

  it("makes the environment of a worker: the run's id and the worker's number", () => {
    expect(runIdentityEnv({ id: "abc123def456", worker: 3 })).toEqual({ [RUN_ID_ENV]: "abc123def456", [WORKER_ENV]: "3" });
  });
});

describe("whether the process owns its worker number", () => {
  afterEach(() => clearRunIdentity());

  it("does when the command set it, or the standalone runtime gave it in AUTOMETA_WORKER", () => {
    clearRunIdentity();
    expect(ownsWorkerNumber({ [WORKER_ENV]: "3" })).toBe(true);
    setRunIdentity({ id: "a1b2c3d4e5", worker: 0 });
    expect(ownsWorkerNumber({})).toBe(true);
  });

  it("does not when the number is the host's (a Vitest, Jest or Playwright worker may be a new process under an old number), or there is none", () => {
    clearRunIdentity();
    expect(ownsWorkerNumber({ JEST_WORKER_ID: "2" })).toBe(false);
    expect(ownsWorkerNumber({ VITEST_WORKER_ID: "2" })).toBe(false);
    expect(ownsWorkerNumber({ TEST_WORKER_INDEX: "2" })).toBe(false);
    expect(ownsWorkerNumber({})).toBe(false);
  });
});
