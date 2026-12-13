import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { clearSecrets, defineEnv, e, loadEnvPool, resolveNodeEnv } from "@autometa/env";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineSuite, readNode, resetRegistry } from "../index";
import { envOutcome, type EnvOutcome } from "../internal";
import type { NodeMeta } from "../registry";

/* eslint-disable @typescript-eslint/no-explicit-any */
const ancestors = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...ancestors(meta.parent), meta] : [meta]);

let dir: string;
const saved = { ...process.env };

const outcomeOf = (
  node: unknown,
  files: Record<string, string>,
  options: { readonly environment?: string; readonly requirements?: Record<string, unknown>; readonly onMissing?: "skip" | "fail" } = {}
): EnvOutcome => {
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(dir, name), text);
  }
  const environment = options.environment ?? "default";
  return envOutcome(ancestors(readNode(node) as NodeMeta), {
    pool: loadEnvPool({ root: dir, environment }),
    environment,
    requirements: options.requirements ?? {},
    onMissing: options.onMissing ?? "skip",
  });
};

beforeEach(() => {
  resetRegistry();
  clearSecrets();
  dir = mkdtempSync(join(tmpdir(), "env-outcome-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const key of ["OUTCOME_URL", "OUTCOME_TOKEN"]) {
    delete process.env[key];
  }
  Object.assign(process.env, saved);
});

describe("envOutcome: what a run does with the features of a node", () => {
  it("is ok when no requires is on the way and the env resolves, and carries the node's values", () => {
    const root = defineSuite({ env: defineEnv({ OUTCOME_URL: e.url().default("https://cafe.example") }) } as never);
    const outcome = outcomeOf(root, {});
    expect(outcome.status).toBe("ok");
    if (outcome.status === "ok") {
      expect(outcome.resolved.values["OUTCOME_URL"]).toBeDefined();
      expect(outcome.resolved.missing).toEqual([]);
    }
  });

  it("is ok when every requires from the root to the node is met", () => {
    const root = defineSuite({ env: defineEnv({ A: e.string().optional() }) } as never);
    const gated = (root as any).group("gated", { requires: ["A"] });
    expect(outcomeOf(gated, { ".env": "A=1" }).status).toBe("ok");
  });

  it("is skipped, with the sentence the run prints, when a requires is not met", () => {
    const root = defineSuite({ env: defineEnv({ A: e.string().optional(), B: e.string().optional() }) } as never);
    const gated = (root as any).group("gated", { requires: ["A", "B"] });
    const outcome = outcomeOf(gated, { ".env": "A=1" });
    expect(outcome).toEqual({
      status: "skipped",
      node: "gated",
      unmet: 'requires env A and B, which the profile "default" does not set',
      reason: '"gated" requires env A and B, which the profile "default" does not set',
    });
  });

  it("names the node whose requires is unmet when it is above the node asked about", () => {
    const root = defineSuite({ env: defineEnv({ A: e.string().optional() }) } as never);
    const group = (root as any).group("g", { requires: ["A"] });
    const module = group.module("m", {});
    const outcome = outcomeOf(module, {});
    expect(outcome.status).toBe("skipped");
    expect(outcome.status === "skipped" ? outcome.node : undefined).toBe("g");
    expect(outcome.status === "skipped" ? outcome.reason : "").toContain('"g" requires env A');
  });

  it("looks a named set up in the config, in the profile that is running", () => {
    const requirements = { importAuth: { anyOf: ["TOKEN", { allOf: ["ISSUER", "SUBJECT"] }] } };
    const root = defineSuite({ env: defineEnv({ TOKEN: e.string().optional(), ISSUER: e.string().optional(), SUBJECT: e.string().optional() }) } as never);
    const mod = (root as any).group("mod", { requires: "importAuth" });
    const outcome = outcomeOf(mod, {}, { requirements, environment: "gateway" });
    expect(outcome.status === "skipped" ? outcome.reason : outcome.status).toBe(
      '"mod" requires env TOKEN or (ISSUER and SUBJECT), which the profile "gateway" does not set'
    );
    expect(outcomeOf(mod, { ".env": "TOKEN=t" }, { requirements }).status).toBe("ok");
  });

  it("fails with AM2525 when a requires is not met and onMissing is fail", () => {
    const root = defineSuite({ env: defineEnv({ A: e.string().optional() }) } as never);
    const gated = (root as any).group("gated", { requires: ["A"] });
    const outcome = outcomeOf(gated, {}, { onMissing: "fail" });
    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed" && outcome.code === "AM2525") {
      expect(outcome.node).toBe("gated");
      expect(outcome.unmet).toBe('requires env A, which the profile "default" does not set');
      expect(outcome.error.code).toBe("AM2525");
      expect(outcome.error.message).toContain('env.onMissing is "fail"');
    } else {
      throw new Error(`expected AM2525, got ${JSON.stringify(outcome.status)}`);
    }
  });

  it("fails with AM2524 for a missing key, listing it, and carries what was resolved", () => {
    const root = defineSuite({ env: defineEnv({ OUTCOME_TOKEN: e.string().secret() }) } as never);
    const outcome = outcomeOf(root, {});
    if (outcome.status === "failed" && outcome.code === "AM2524") {
      expect(outcome.node).toBe("root");
      expect(outcome.resolved.missing).toEqual(["OUTCOME_TOKEN"]);
      expect(outcome.error.code).toBe("AM2524");
      expect(outcome.error.message).toContain("missing: OUTCOME_TOKEN");
    } else {
      throw new Error(`expected AM2524, got ${JSON.stringify(outcome.status)}`);
    }
  });

  it("fails with AM2524 for a value that does not parse, and never puts a secret's value in the message", () => {
    const root = defineSuite({ env: defineEnv({ OUTCOME_URL: e.url(), OUTCOME_TOKEN: e.url().secret() }) } as never);
    const outcome = outcomeOf(root, { ".env": "OUTCOME_URL=cafe\nOUTCOME_TOKEN=hunter2-hunter2" });
    if (outcome.status === "failed" && outcome.code === "AM2524") {
      expect(outcome.resolved.invalid.map((problem) => problem.key).sort()).toEqual(["OUTCOME_TOKEN", "OUTCOME_URL"]);
      expect(outcome.error.message).toContain("invalid: OUTCOME_URL");
      expect(outcome.error.message).not.toContain("hunter2");
    } else {
      throw new Error(`expected AM2524, got ${JSON.stringify(outcome.status)}`);
    }
  });

  it("skips before it validates: a key that is required and named in requires is skipped, not failed", () => {
    const root = defineSuite({ env: defineEnv({ KEY: e.string().optional() }) } as never);
    const gated = (root as any).group("gated", { env: (parent: any) => ({ KEY: parent.KEY.required() }), requires: ["KEY"] });
    expect(outcomeOf(gated, {}).status).toBe("skipped");
  });

  it("looks a key that no node declares up in the files and the process, when a named set lists it", () => {
    const requirements = { sandbox: "SANDBOX_FLAG" };
    const root = defineSuite({ env: defineEnv({ A: e.string().optional() }) } as never);
    const gated = (root as any).group("gated", { requires: "sandbox" });
    expect(outcomeOf(gated, {}, { requirements }).status).toBe("skipped");
    expect(outcomeOf(gated, { ".env": "SANDBOX_FLAG=1" }, { requirements }).status).toBe("ok");
  });

  it("throws AM2523 for a set the config does not define", () => {
    const root = defineSuite({ env: defineEnv({ A: e.string().optional() }) } as never);
    const gated = (root as any).group("gated", { requires: "importAuth" });
    expect(() => outcomeOf(gated, {}, { requirements: { other: "A" } })).toThrow(/AM2523/);
  });

  it("resolves each node through the function it is given, so a caller can keep a cache", () => {
    const root = defineSuite({ env: defineEnv({ A: e.string().optional() }) } as never);
    const gated = (root as any).group("gated", { requires: ["A"] });
    writeFileSync(join(dir, ".env"), "A=1");
    const pool = loadEnvPool({ root: dir, environment: "default" });
    const asked: string[] = [];
    const outcome = envOutcome(
      ancestors(readNode(gated) as NodeMeta),
      { pool, environment: "default", requirements: {}, onMissing: "skip" },
      (meta) => {
        asked.push(meta.path);
        return resolveNodeEnv(meta.env, pool);
      }
    );
    expect(outcome.status).toBe("ok");
    expect(asked).toContain("gated");
  });

  it("reads no registry: nodes from another copy of the package give the same answer", () => {
    const root = defineSuite({ env: defineEnv({ A: e.string().optional() }) } as never);
    const gated = (root as any).group("gated", { requires: ["A"] });
    const chain = ancestors(readNode(gated) as NodeMeta);
    resetRegistry();
    writeFileSync(join(dir, ".env"), "");
    const outcome = envOutcome(chain, {
      pool: loadEnvPool({ root: dir, environment: "default" }),
      environment: "default",
      requirements: {},
      onMissing: "skip",
    });
    expect(outcome.status).toBe("skipped");
  });
});
