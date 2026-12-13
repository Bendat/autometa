import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { clearSecrets, defineEnv, e } from "@autometa/env";
import { registerTestListener, resetEventBus, type AttachmentEvent } from "@autometa/events";
import { ScenarioPendingError, runWithAttachmentContext } from "@autometa/executor";
import type { SimplePickle } from "@autometa/gherkin";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import { createTreeEnvironment } from "../executor";
import type { EnvContext, HookRegistration, NodeMeta, StepRegistration } from "../registry";

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
  readonly hooks: readonly { readonly handler: (context: { world: unknown }) => unknown }[];
}

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

/** The environment of a feature on `node`, with the steps and hooks registered so far. */
const build = (node: unknown): Built => {
  const meta = readNode(node) as NodeMeta;
  const registrations = getRegistry().registrations;
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as unknown as Built;
};

const failure = async (run: () => unknown): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a failure");
};

let dir: string;
const use = (files: Record<string, string>, extra: Partial<EnvContext> = {}): void => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  getRegistry().envContext = { root: dir, environment: "default", requirements: {}, onMissing: "skip", ...extra };
};

const saved = { ...process.env };
beforeEach(() => {
  resetRegistry();
  clearSecrets();
  dir = mkdtempSync(join(tmpdir(), "tree-env-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const key of ["CAFE_URL", "TILL_TOKEN", "GATEWAY_KEY"]) {
    delete process.env[key];
  }
  Object.assign(process.env, saved);
});

describe("a node's env declaration", () => {
  it("records the names and flags of every key it sees, and the keys it added or refined, never a value", () => {
    const rootEnv = defineEnv({ CAFE_URL: e.url().default("https://cafe.example"), TILL_TOKEN: e.string().secret().optional() });
    const root = defineSuite({ env: rootEnv } as never);
    const till = (root as any).group("till", { env: (parent: any) => ({ TILL_TOKEN: parent.TILL_TOKEN.required(), DRAWER: e.int().default(3) }) });
    expect(till.decl.env).toEqual({
      CAFE_URL: { required: false, secret: false, hasDefault: true },
      TILL_TOKEN: { required: true, secret: true, hasDefault: false },
      DRAWER: { required: false, secret: false, hasDefault: true },
    });
    expect(till.decl.own.env).toEqual(["TILL_TOKEN", "DRAWER"]);
    expect(root.decl.own.env).toEqual(["CAFE_URL", "TILL_TOKEN"]);
    // The snapshot of the model: JSON that holds keys and flags, and no default or secret value.
    expect(JSON.stringify(till.decl)).not.toContain("cafe.example");
  });

  it("snapshots a node's env as keys and flags, whatever the values are", () => {
    use({ ".env": "TILL_TOKEN=do-not-show-this-token\nCAFE_URL=https://from-file.example" });
    const root = defineSuite({
      env: defineEnv({ CAFE_URL: e.url().default("https://cafe.example"), TILL_TOKEN: e.string().secret().optional(), SEATS: e.int().default(12) }),
    } as never);
    const text = JSON.stringify((root as any).decl.env, null, 2);
    expect(text).toMatchInlineSnapshot(`
      "{
        "CAFE_URL": {
          "required": false,
          "secret": false,
          "hasDefault": true
        },
        "TILL_TOKEN": {
          "required": false,
          "secret": true,
          "hasDefault": false
        },
        "SEATS": {
          "required": false,
          "secret": false,
          "hasDefault": true
        }
      }"
    `);
    for (const value of ["do-not-show-this-token", "from-file.example", "cafe.example"]) {
      expect(JSON.stringify((root as any).decl)).not.toContain(value);
    }
  });

  it("takes a schema extended from the parent's, and refuses one extended from another node's", () => {
    const rootEnv = defineEnv({ A: e.string().optional() });
    const root = defineSuite({ env: rootEnv } as never);
    const ok = (root as any).group("ok", { env: rootEnv.extend((parent) => ({ A: parent.A.required() })) });
    expect(ok.decl.own.env).toEqual(["A"]);
    expect(() => (root as any).group("bad", { env: defineEnv({ A: e.string() }) })).toThrow(/AM2521.*was not extended from its parent's schema/);
  });

  it("refuses an inherited key redefined, in code that is not type-checked", () => {
    const root = defineSuite({ env: defineEnv({ A: e.string() }) } as never);
    expect(() => (root as any).group("g", { env: () => ({ A: e.int() }) })).toThrow(/AM2521.*A is inherited/);
  });

  it("checks `requires`: a name, or keys of the node's own env", () => {
    const root = defineSuite({ env: defineEnv({ A: e.string().optional() }) } as never);
    expect((root as any).group("by-name", { requires: "importAuth" }).decl.own.requires).toBe("importAuth");
    expect((root as any).group("by-keys", { requires: ["A"] }).decl.own.requires).toEqual(["A"]);
    const unknown = (): unknown => (root as any).group("typo", { requires: ["AA"] });
    expect(unknown).toThrow(SuiteTreeError);
    expect(unknown).toThrow(/AM2522.*"AA" is not a key of this node's env. Its keys are A\./);
    expect(() => (root as any).group("odd", { requires: 3 })).toThrow(/AM2522/);
    expect(() => (root as any).group("empty", { requires: "" })).toThrow(/AM2522/);
  });
});

describe("env in a step's world", () => {
  it("holds the parsed values of the node, from defaults, files and the process, typed by the declaration", async () => {
    use({ ".env": "DRAWER=12\nCAFE_URL=http://file.test" });
    const name = "CAFE_URL";
    process.env[name] = "http://process.test";
    const root = defineSuite({ env: defineEnv({ CAFE_URL: e.url(), DRAWER: e.int(), TILL_MODE: e.enum(["a", "b"]).default("b") }) } as never);
    let seen: unknown;
    root.Given("a look", ({ env }: any) => { seen = { ...env }; });
    await build(root).steps[0]?.handler({});
    expect(seen).toEqual({ CAFE_URL: "http://process.test", DRAWER: 12, TILL_MODE: "b" });
  });

  it("is the node's own merged view: a group sees the root's keys and its own, a sibling's are not there", async () => {
    use({ ".env": "R=1\nG=2\nH=3" });
    const root = defineSuite({ env: defineEnv({ R: e.int() }) } as never);
    const g = (root as any).group("g", { env: () => ({ G: e.int() }) });
    (root as any).group("h", { env: () => ({ H: e.int() }) });
    const seen: unknown[] = [];
    g.Given("a look", ({ env }: any) => { seen.push({ ...env }); });
    await build(g).steps[0]?.handler({});
    expect(seen).toEqual([{ R: 1, G: 2 }]);
  });

  it("is not enumerable on the world, and hides a secret from spreading and JSON while reading by name works", async () => {
    use({ ".env": "TOKEN=hunter2hunter2\nPLAIN=visible" });
    const root = defineSuite({ env: defineEnv({ TOKEN: e.string().secret(), PLAIN: e.string() }) } as never);
    let out: Record<string, unknown> = {};
    root.Given("a look", (world: any) => {
      out = { worldKeys: Object.keys(world), spread: { ...world.env }, json: JSON.stringify(world.env), token: world.env.TOKEN };
    });
    await build(root).steps[0]?.handler({});
    expect(out["worldKeys"]).not.toContain("env");
    expect(out["spread"]).toEqual({ PLAIN: "visible" });
    expect(out["json"]).toBe('{"PLAIN":"visible"}');
    expect(out["token"]).toBe("hunter2hunter2");
  });

  it("gives hooks and fixture factories the env of their node", async () => {
    use({ ".env": "BASE=http://x.test" });
    const root = defineSuite({
      env: defineEnv({ BASE: e.url() }),
      fixtures: () => ({ client: ({ env }: any) => `client for ${env.BASE}` }),
    } as never);
    const seen: unknown[] = [];
    root.Before(({ env }: any) => { seen.push(env.BASE); });
    root.Given("a look", ({ app }: any) => { seen.push(app.client); });
    const built = build(root);
    await built.hooks.find((hook) => hook !== undefined)?.handler({ world: {} });
    await built.steps[0]?.handler({});
    expect(seen).toEqual(["http://x.test", "client for http://x.test"]);
  });

  it("fails with one report naming every missing key and every bad value of the node, secrets unshown", async () => {
    use({ ".env": "BAD=nope\nTOKEN=zzzzzzzz" });
    const root = defineSuite({ env: defineEnv({ MISSING: e.string(), BAD: e.int(), TOKEN: e.int().secret() }) } as never);
    root.Given("a look", () => undefined);
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(error.code).toBe("AM2524");
    expect(error.message).toContain('The env of "root" could not be resolved for the profile "default"');
    expect(error.message).toContain("missing: MISSING (no value in .env, the process environment, and no default)");
    expect(error.message).toContain('invalid: BAD: expected a whole number, got "nope" (from file:.env:1)');
    expect(error.message).toContain("TOKEN: expected a whole number, got a value of 8 characters");
    expect(error.message).not.toContain("zzzzzzzz");
  });

  it("fails the node's hooks the same way, and leaves a node with a sound env alone", async () => {
    use({});
    const root = defineSuite({ env: defineEnv({ NEEDED: e.string() }) } as never);
    const fine = (root as any).group("fine", {});
    root.Before(() => undefined);
    const error = await failure(() => build(fine).hooks[0]?.handler({ world: {} }));
    expect(error.code).toBe("AM2524");
  });
});

describe("secrets are redacted", () => {
  it("in errors that leave a step, in log and in attach", async () => {
    use({ ".env": "TOKEN=hunter2hunter2" });
    const root = defineSuite({ env: defineEnv({ TOKEN: e.string().secret() }) } as never);
    root.Given("a leak", ({ env }: any) => { throw new Error(`login failed for ${env.TOKEN}`); });
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(error.message).toBe("login failed for ‹TOKEN›");
    expect(error.stack).not.toContain("hunter2hunter2");
  });

  it("in an error an async step rejects with", async () => {
    use({ ".env": "TOKEN=hunter2hunter2" });
    const root = defineSuite({ env: defineEnv({ TOKEN: e.string().secret() }) } as never);
    root.Given("a leak", async ({ env }: any) => { await Promise.resolve(); throw new Error(`rejected: ${env.TOKEN}`); });
    expect((await failure(() => build(root).steps[0]?.handler({}))).message).toBe("rejected: ‹TOKEN›");
  });
});

describe("a secret in what attach writes", () => {
  const pickle = { feature: { name: "F" }, scenario: { name: "S" } } as unknown as SimplePickle;

  /** The attachments a step makes, as the events a reporter hears. */
  const attachmentsOf = async (declared: string, step: (world: any) => void): Promise<AttachmentEvent[]> => {
    use({ ".env": `PIN=${declared}` });
    const root = defineSuite({ env: defineEnv({ PIN: e.string().secret() }) } as never);
    root.Given("a note", step);
    const seen: AttachmentEvent[] = [];
    registerTestListener({ onAttachment: ({ event }) => void seen.push(event) });
    await runWithAttachmentContext({ pickle }, async () => {
      await build(root).steps[0]?.handler({});
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return seen;
  };

  const decode = (event: AttachmentEvent): string =>
    event.encoding === "base64" ? Buffer.from(event.body, "base64").toString("utf8") : event.body;

  beforeEach(() => resetEventBus());
  afterEach(() => resetEventBus());

  it("is masked in bytes that decode as text, which stay bytes", async () => {
    const [event] = await attachmentsOf("hunter2-pin-value", ({ env, attach }: any) => {
      attach("bytes", new TextEncoder().encode(`pin=${env.PIN}`));
    });
    expect(event?.encoding).toBe("base64");
    expect(event?.mediaType).toBe("application/octet-stream");
    expect(decode(event as AttachmentEvent)).toBe("pin=‹PIN›");
    expect(JSON.stringify(event)).not.toContain(Buffer.from("pin=hunter2-pin-value").toString("base64"));
  });

  it("is masked in bytes that are not valid UTF-8, such as a latin1 file", async () => {
    const [event] = await attachmentsOf("hunter2-pin-value", ({ env, attach }: any) => {
      attach("latin1", Uint8Array.from(Buffer.from(`café pin=${env.PIN}`, "latin1")));
    });
    expect(Buffer.from(event?.body ?? "", "base64").toString("base64")).toBe(
      Buffer.from([...Buffer.from("café pin=", "latin1"), ...Buffer.from("‹PIN›")]).toString("base64")
    );
  });

  it("is masked in text and in data, as before", async () => {
    const events = await attachmentsOf("hunter2-pin-value", ({ env, attach, log }: any) => {
      attach("text", `pin=${env.PIN}`);
      attach("data", { pin: env.PIN });
      log(`pin=${env.PIN}`);
    });
    expect(events.map(decode)).toEqual(["pin=‹PIN›", '{"pin":"‹PIN›"}', "pin=‹PIN›"]);
  });

  it("is masked in every value of a console-shaped `log` call, at every level", async () => {
    const events = await attachmentsOf("hunter2-pin-value", ({ env, log }: any) => {
      log("pin", env.PIN, { pin: env.PIN });
      log.warn("pin=%s", env.PIN);
      log.error(new Error(`bad ${env.PIN}`).message);
    });
    expect(events.map(decode)).toEqual(["pin ‹PIN› { pin: '‹PIN›' }", "pin=‹PIN›", "bad ‹PIN›"]);
    expect(events.map((event) => event.mediaType)).toEqual([
      "text/x.cucumber.log+plain",
      "text/x.cucumber.log+plain;level=warn",
      "text/x.cucumber.log+plain;level=error",
    ]);
  });

  it("is masked in the name of an attachment, and in its file name", async () => {
    const [event] = await attachmentsOf("hunter2-pin-value", ({ env, attach }: any) => {
      attach(`pin ${env.PIN}`, "x", { fileName: `pin-${env.PIN}.txt` });
    });
    expect(event?.name).toBe("pin ‹PIN›");
    expect(event?.fileName).toBe("pin-‹PIN›.txt");
  });

  it("leaves bytes that are not text, and bytes without a secret, as they were", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00]);
    const plain = new TextEncoder().encode("nothing to hide");
    const events = await attachmentsOf("hunter2-pin-value", ({ attach }: any) => {
      attach("image", png);
      attach("plain", plain);
    });
    expect(events.map((event) => event.body)).toEqual([Buffer.from(png).toString("base64"), Buffer.from(plain).toString("base64")]);
  });
});

describe("requires", () => {
  const pending = (error: unknown): string | undefined => (error instanceof ScenarioPendingError ? error.reason : undefined);

  it("skips a scenario whose keys are not all set, with the reason, before any hook runs", async () => {
    use({ ".env": "A=1" });
    const root = defineSuite({ env: defineEnv({ A: e.string().optional(), B: e.string().optional() }) } as never);
    const gated = (root as any).group("gated", { requires: ["A", "B"] });
    const ran: string[] = [];
    gated.Before(() => { ran.push("hook"); });
    gated.Given("a step", () => { ran.push("step"); });
    const built = build(gated);
    await built.hooks[0]?.handler({ world: {} });
    const error = await failure(() => built.steps[0]?.handler({}));
    expect(ran).toEqual([]);
    expect(pending(error)).toBe('"gated" requires env A and B, which the profile "default" does not set');
  });

  it("runs the scenario when every key is set", async () => {
    use({ ".env": "A=1\nB=2" });
    const root = defineSuite({ env: defineEnv({ A: e.string().optional(), B: e.string().optional() }) } as never);
    const gated = (root as any).group("gated", { requires: ["A", "B"] });
    const ran: string[] = [];
    gated.Given("a step", () => { ran.push("step"); });
    await build(gated).steps[0]?.handler({});
    expect(ran).toEqual(["step"]);
  });

  it("looks a name up in the config's sets, with anyOf and allOf", async () => {
    const requirements = { importAuth: { anyOf: ["TOKEN", { allOf: ["ISSUER", "SUBJECT"] }] } };
    const shape = { TOKEN: e.string().optional(), ISSUER: e.string().optional(), SUBJECT: e.string().optional() };
    for (const [files, expected] of [["ISSUER=a", "skipped"], ["ISSUER=a\nSUBJECT=b", "ran"], ["TOKEN=t", "ran"]] as const) {
      resetRegistry();
      use({ ".env": files }, { requirements });
      const root = defineSuite({ env: defineEnv(shape) } as never);
      const mod = (root as any).group("mod", { requires: "importAuth" });
      let outcome = "ran";
      mod.Given("a step", () => undefined);
      await (async () => build(mod).steps[0]?.handler({}))().catch((error) => { outcome = pending(error) === undefined ? "other" : "skipped"; });
      expect(outcome, files).toBe(expected);
    }
  });

  it("gives the sentence of the requirement as the reason", async () => {
    use({}, { requirements: { importAuth: { anyOf: ["TOKEN", { allOf: ["ISSUER", "SUBJECT"] }] } }, environment: "gateway" });
    const root = defineSuite({ env: defineEnv({ TOKEN: e.string().optional(), ISSUER: e.string().optional(), SUBJECT: e.string().optional() }) } as never);
    const mod = (root as any).group("mod", { requires: "importAuth" });
    mod.Given("a step", () => undefined);
    expect(pending(await failure(() => build(mod).steps[0]?.handler({})))).toBe(
      '"mod" requires env TOKEN or (ISSUER and SUBJECT), which the profile "gateway" does not set'
    );
  });

  it("applies a group's requirement to its modules", async () => {
    use({});
    const root = defineSuite({ env: defineEnv({ A: e.string().optional() }) } as never);
    const group = (root as any).group("g", { requires: ["A"] });
    const module = group.module("m", {});
    module.Given("a step", () => undefined);
    expect(pending(await failure(() => build(module).steps[0]?.handler({})))).toContain('"g" requires env A');
  });

  it("fails instead of skipping when the profile says onMissing: fail", async () => {
    use({}, { onMissing: "fail" });
    const root = defineSuite({ env: defineEnv({ A: e.string().optional() }) } as never);
    const gated = (root as any).group("gated", { requires: ["A"] });
    gated.Given("a step", () => undefined);
    const error = await failure(() => build(gated).steps[0]?.handler({}));
    expect(error.code).toBe("AM2525");
    expect(error.message).toContain('env.onMissing is "fail"');
  });

  it("stops with AM2523 when a name is not in the config", async () => {
    use({}, { requirements: { other: "A" } });
    const root = defineSuite({ env: defineEnv({ A: e.string().optional() }) } as never);
    const gated = (root as any).group("gated", { requires: "importAuth" });
    gated.Given("a step", () => undefined);
    const error = await failure(() => build(gated).steps[0]?.handler({}));
    expect(error.code).toBe("AM2523");
    expect(error.message).toContain('The config defines "other"');
  });

  it("skips before it validates: a key that is required and named in requires skips, it does not fail", async () => {
    use({});
    const root = defineSuite({ env: defineEnv({ KEY: e.string().optional() }) } as never);
    const gated = (root as any).group("gated", { env: (parent: any) => ({ KEY: parent.KEY.required() }), requires: ["KEY"] });
    gated.Given("a step", () => undefined);
    expect(pending(await failure(() => build(gated).steps[0]?.handler({})))).toContain("requires env KEY");
  });
});

describe("without a project", () => {
  it("resolves from the working folder and AUTOMETA_ENVIRONMENT", async () => {
    delete getRegistry().envContext;
    const root = defineSuite({ env: defineEnv({ CAFE_MODE: e.string().default("local") }) } as never);
    let seen: unknown;
    root.Given("a look", ({ env }: any) => { seen = env.CAFE_MODE; });
    await build(root).steps[0]?.handler({});
    expect(seen).toBe("local");
  });
});
