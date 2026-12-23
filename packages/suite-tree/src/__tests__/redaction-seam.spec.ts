import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { EnsureAggregateError, EnsureError, UnawaitedAssertionError } from "@autometa/assertions";
import { clearSecrets, defineEnv, e } from "@autometa/env";
import { ScenarioPendingError, runInStepScope } from "@autometa/executor";
import { runHookScope } from "@autometa/executor/internal";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineMatcher, defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import { createTreeEnvironment } from "../executor";
import { endEpoch, epochOf } from "../fixture-runtime";
import { runFeature } from "./run-feature";
import type { EnvContext, HookRegistration, NodeMeta, StepRegistration } from "../registry";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Every way an error can leave a step, a hook or a cleanup, with a registered secret in it. The rule is one: nothing
 * that is reachable from what the runner is handed may hold the secret, and the error keeps its class, name and code.
 * The scanner below is independent of the redactor: it reads every string reachable from the error the way a reporter
 * or a serializer could (own properties, hidden ones included, collections and bytes), so a field the redactor does not
 * know about still fails the test.
 */

const SECRET = "hunter2hunter2";
const MASK = "‹TOKEN›";

interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
  readonly hooks: readonly { readonly handler: (context: { world: unknown }) => unknown }[];
  readonly environment: Record<string, any>;
}

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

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

/** An error with a cause (the project's `lib` predates the `cause` option of the constructor). */
const caused = <E extends Error>(error: E, cause: unknown): E => Object.assign(error, { cause });

const failure = async (run: () => unknown): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a failure");
};

/** Every string reachable from `value`, whatever the field is called. A cycle is visited once. */
const reachable = (value: unknown, seen = new Set<unknown>(), found: string[] = []): string[] => {
  if (typeof value === "string") {
    found.push(value);
    return found;
  }
  if (typeof value !== "object" || value === null || seen.has(value)) {
    return found;
  }
  seen.add(value);
  if (value instanceof Error) {
    // What a reporter prints first: the stack is an accessor of the error, which the walk of own values below does not read.
    reachable(value.stack, seen, found);
    reachable(value.message, seen, found);
  }
  if (ArrayBuffer.isView(value)) {
    found.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("latin1"));
    return found;
  }
  if (value instanceof Map) {
    for (const [key, inner] of value) {
      reachable(key, seen, found);
      reachable(inner, seen, found);
    }
    return found;
  }
  if (value instanceof Set) {
    for (const inner of value) {
      reachable(inner, seen, found);
    }
    return found;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor !== undefined && "value" in descriptor) {
      reachable(descriptor.value, seen, found);
    }
  }
  return found;
};

const leaks = (value: unknown): string[] => reachable(value).filter((text) => text.includes(SECRET));

let dir: string;
const use = (): void => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".env"), `TOKEN=${SECRET}`);
  getRegistry().envContext = { root: dir, environment: "default", requirements: {}, onMissing: "skip" } as EnvContext;
};

const declared = (extra: object = {}): object => ({ env: defineEnv({ TOKEN: e.string().secret() }), ...extra });

/** A step run the way the runner runs it: inside a step scope, so the step-end finalizers run before it is reported. */
const stepFailure = async (
  body: (world: Record<string, any>) => unknown,
  declaration: object = declared(),
  timeout?: { readonly milliseconds: number; readonly createError: () => Error }
): Promise<any> => {
  use();
  resetRegistry();
  const root = defineSuite(declaration as never);
  root.Given("a leak", body as never);
  const built = build(root);
  return failure(() => runInStepScope(async () => built.steps[0]?.handler({}), timeout));
};

beforeEach(() => {
  resetRegistry();
  clearSecrets();
  dir = mkdtempSync(join(tmpdir(), "tree-redaction-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  clearSecrets();
});

describe("a step's assertion failure", () => {
  it("a plain EnsureError in a hard node", async () => {
    const error = await stepFailure(({ env, ensure }) => ensure(env.TOKEN).toBe("x"));
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.name).toBe("EnsureError");
    expect(error.matcher).toBe("toBe");
    expect(leaks(error)).toEqual([]);
    expect(error.message).toContain(MASK);
  });

  it("an ensure.soft in a hard node, collected and thrown at the end of the step", async () => {
    const error = await stepFailure(({ env, ensure }) => {
      ensure.soft(env.TOKEN).toBe("x");
      ensure.soft({ token: env.TOKEN }).toEqual({ token: "y" });
    });
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.name).toBe("EnsureAggregateError");
    expect(error.failures).toHaveLength(2);
    expect(error.failures[0].error).toBeInstanceOf(EnsureError);
    expect(leaks(error)).toEqual([]);
    expect(error.message).toContain(MASK);
    expect(error.failures[0].message).toContain(MASK);
    expect(error.failures[0].error.actual).toBe(MASK);
    expect(error.failures[1].error.actual).toEqual({ token: MASK });
  });

  it("an ensure.soft in a hard node when the step also throws an error of its own", async () => {
    const error = await stepFailure(({ env, ensure }) => {
      ensure.soft(env.TOKEN).toBe("x");
      throw new Error(`login failed for ${env.TOKEN}`);
    });
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(error.cause).toBeInstanceOf(Error);
    expect(leaks(error)).toEqual([]);
  });

  it("the aggregate of a soft node", async () => {
    const error = await stepFailure(
      ({ env, ensure }) => {
        ensure(env.TOKEN).toBe("x");
        ensure({ token: env.TOKEN }).toEqual({ token: "y" });
      },
      declared({ assertions: { mode: "soft" } })
    );
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(leaks(error)).toEqual([]);
    expect(error.failures[0].error.actual).toBe(MASK);
  });

  it("an ensure.all block, synchronous and asynchronous", async () => {
    const sync = await stepFailure(({ env, ensure }) =>
      ensure.all(() => {
        ensure(env.TOKEN).toBe("x");
        ensure.soft({ token: env.TOKEN }).toEqual({ token: "y" });
      })
    );
    expect(sync).toBeInstanceOf(EnsureAggregateError);
    expect(leaks(sync)).toEqual([]);
    const asynchronous = await stepFailure(({ env, ensure }) =>
      ensure.all(async () => {
        await Promise.resolve();
        ensure(env.TOKEN).toBe("x");
      })
    );
    expect(asynchronous).toBeInstanceOf(EnsureAggregateError);
    expect(leaks(asynchronous)).toEqual([]);
  });

  it("an assertion given a label that holds the secret", async () => {
    const error = await stepFailure(({ env, ensure }) => ensure(1, { label: `token ${env.TOKEN}` }).toBe(2));
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.label).toBe(`token ${MASK}`);
    expect(leaks(error)).toEqual([]);
  });

  it("the actual and expected values that are not plain: a class instance, a Map, a Set and bytes", async () => {
    class Credentials {
      constructor(readonly token: string) {}
    }
    const error = await stepFailure(({ env, ensure }) =>
      ensure.all(() => {
        ensure(new Credentials(env.TOKEN)).toEqual(new Credentials("other"));
        ensure(new Map([["auth", env.TOKEN]])).toEqual(new Map([["auth", "other"]]));
        ensure(new Set([env.TOKEN])).toEqual(new Set(["other"]));
        ensure(Buffer.from(`Bearer ${env.TOKEN}`)).toEqual(Buffer.from("Bearer other"));
      })
    );
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(leaks(error)).toEqual([]);
  });
});

describe("a step's other failures", () => {
  it("an error with a cause chain", async () => {
    const error = await stepFailure(({ env }) => {
      throw caused(new Error("outer"), caused(new TypeError(`inner ${env.TOKEN}`), `root ${env.TOKEN}`));
    });
    expect(error.name).toBe("Error");
    expect(error.cause).toBeInstanceOf(TypeError);
    expect(leaks(error)).toEqual([]);
    expect(error.cause.message).toBe(`inner ${MASK}`);
    expect(error.cause.cause).toBe(`root ${MASK}`);
  });

  it("an error whose cause chain is a cycle", async () => {
    const error = await stepFailure(({ env }) => {
      const first = new Error(`first ${env.TOKEN}`);
      const second = caused(new Error(`second ${env.TOKEN}`), first);
      (first as { cause?: unknown }).cause = second;
      throw first;
    });
    expect(leaks(error)).toEqual([]);
    expect(error.message).toBe(`first ${MASK}`);
    expect(error.cause.cause).toBe(error);
  });

  it("a thrown string, and a thrown plain object", async () => {
    expect(await stepFailure(({ env }) => { throw `bad ${env.TOKEN}`; })).toBe(`bad ${MASK}`);
    const thrown = await stepFailure(({ env }) => { throw { status: 401, detail: env.TOKEN, nested: [env.TOKEN] }; });
    expect(thrown).toEqual({ status: 401, detail: MASK, nested: [MASK] });
  });

  it("a thrown value that is not text or an object is left alone", async () => {
    expect(await stepFailure(() => { throw 42; })).toBe(42);
    expect(await stepFailure(() => { throw null; })).toBeNull();
  });

  it("an error that keeps its code and its own fields", async () => {
    class ApiError extends Error {
      readonly code = "AM9999";
      constructor(readonly status: number, message: string, readonly headers: Record<string, string>) {
        super(message);
        this.name = "ApiError";
      }
    }
    const error = await stepFailure(({ env }) => {
      throw new ApiError(401, `rejected ${env.TOKEN}`, { authorization: `Bearer ${env.TOKEN}`, accept: "json" });
    });
    expect(error).toBeInstanceOf(ApiError);
    expect(error.name).toBe("ApiError");
    expect(error.code).toBe("AM9999");
    expect(error.status).toBe(401);
    expect(error.headers).toEqual({ authorization: `Bearer ${MASK}`, accept: "json" });
    expect(leaks(error)).toEqual([]);
  });

  it("a frozen error", async () => {
    const error = await stepFailure(({ env }) => {
      throw Object.freeze(new RangeError(`frozen ${env.TOKEN}`));
    });
    expect(error).toBeInstanceOf(RangeError);
    expect(error.name).toBe("RangeError");
    expect(leaks(error)).toEqual([]);
  });

  it("an error whose message and cause are getters, on the class and on the error", async () => {
    class TillError extends Error {
      readonly code = "AM9004";
      constructor(private readonly token: string) {
        super();
        this.name = "TillError";
      }
      override get message(): string {
        return `the till rejected ${this.token}`;
      }
    }
    const error = await stepFailure(({ env }) => {
      const failed = new TillError(env.TOKEN);
      Object.defineProperty(failed, "cause", { get: () => new Error(`cause ${env.TOKEN}`), configurable: true });
      throw failed;
    });
    expect(error).toBeInstanceOf(TillError);
    expect(error.name).toBe("TillError");
    expect(error.code).toBe("AM9004");
    expect(error.message).toBe(`the till rejected ${MASK}`);
    expect(leaks(error)).toEqual([]);
  });

  it("a cyclic value in an assertion, with the secret past the inspect limits", async () => {
    const error = await stepFailure(({ env, ensure }) => {
      const subject: unknown[] = Array.from({ length: 201 }, (_, at) => `entry ${at}`);
      subject.push(env.TOKEN);
      subject.push(subject);
      ensure.soft(subject).toEqual([]);
    });
    expect(error).toBeInstanceOf(EnsureAggregateError);
    expect(leaks(error)).toEqual([]);
  });

  it("a scenario skipped with a reason that holds the secret keeps its class", async () => {
    const error = await stepFailure(({ env, skip }) => skip(`skipped for ${env.TOKEN}`));
    expect(error).toBeInstanceOf(ScenarioPendingError);
    expect(leaks(error)).toEqual([]);
  });

  it("AM5001: an assertion nobody awaited, whose failure line holds the secret", async () => {
    const toBeSignedWith = defineMatcher({ check: (actual: string, key: string) => ({ pass: actual === key }) });
    const error = await stepFailure(({ env, ensure }) => {
      void ensure(Promise.resolve("another key")).resolves.toBeSignedWith(env.TOKEN);
    }, declared({ assertions: { matchers: { toBeSignedWith } } }));
    expect(error).toBeInstanceOf(UnawaitedAssertionError);
    expect(error.code).toBe("AM5001");
    expect(error.unawaited).toHaveLength(1);
    expect(leaks(error)).toEqual([]);
    expect(error.message).toContain(MASK);
  });

  it.each(["Before", "BeforeAll"] as const)(
    "AM5001 from a %s hook: what it forgot to await is masked as a step's is",
    async (hook) => {
      const toBeSignedWith = defineMatcher({ check: (actual: string, key: string) => ({ pass: actual === key }) });
      const root = defineSuite(declared({ assertions: { matchers: { toBeSignedWith } } })) as any;
      use();
      root[hook](({ env, ensure }: any) => {
        void ensure(Promise.resolve("another key")).resolves.toBeSignedWith(env.TOKEN);
      });
      const built = build(root);
      const handler = () => built.hooks[0]?.handler({ world: {} });

      const error = await failure(() => (hook === "Before" ? runHookScope(async () => await handler()) : handler()));

      expect(error.code).toBe("AM5001");
      expect(leaks(error)).toEqual([]);
      expect(error.message).toContain(MASK);
    }
  );

  it("AM5001 on a step that also failed with the secret in its error", async () => {
    const error = await stepFailure(({ env, ensure }) => {
      void ensure(Promise.reject(new Error(`rejected with ${env.TOKEN}`))).rejects.toThrow("something else");
      throw new Error(`step failed with ${env.TOKEN}`);
    });
    expect(error).toBeInstanceOf(UnawaitedAssertionError);
    expect(error.code).toBe("AM5001");
    expect(leaks(error)).toEqual([]);
  });

  it("an async rejection settled at the end of the step: a custom matcher that crashes", async () => {
    const toBeLoggedIn = defineMatcher({
      check: async (actual: string) => {
        await Promise.resolve();
        throw new Error(`the matcher crashed on ${actual}`);
      },
    });
    const error = await stepFailure(({ env, ensure }) => {
      ensure(env.TOKEN).toBeLoggedIn();
    }, declared({ assertions: { matchers: { toBeLoggedIn } } }));
    expect(error).toBeInstanceOf(Error);
    expect(leaks(error)).toEqual([]);
  });

  it("a step that times out with failures collected: the aggregate is the timeout's cause", async () => {
    class StepTimeout extends Error {
      readonly code = "AM4001";
    }
    const error = await stepFailure(
      async ({ env, ensure }) => {
        ensure.soft(env.TOKEN).toBe("x");
        await new Promise(() => undefined);
      },
      declared(),
      { milliseconds: 20, createError: () => new StepTimeout("step timed out") }
    );
    expect(error).toBeInstanceOf(StepTimeout);
    expect(error.code).toBe("AM4001");
    expect(error.cause).toBeInstanceOf(EnsureAggregateError);
    expect(leaks(error)).toEqual([]);
  });

  // Heavy, synchronous work: Vitest 4 counts that against the test's timeout, and under coverage it passes 5 s on CI.
  it("a large aggregate, in time that grows linearly with its size", async () => {
    const timed = async (count: number) => {
      const started = performance.now();
      const error = await stepFailure(({ env, ensure }) => {
        for (let index = 0; index < count; index += 1) {
          ensure.soft({ index, token: env.TOKEN }).toEqual({ index, token: "other" });
        }
      });
      return { error, milliseconds: performance.now() - started };
    };
    const small = await timed(300);
    const large = await timed(3000);
    expect(large.error).toBeInstanceOf(EnsureAggregateError);
    expect(large.error.failures).toHaveLength(3000);
    expect(leaks(large.error)).toEqual([]);
    // Ten times the failures should cost about ten times the time; quadratic work would cost about a hundred. A ratio
    // rather than a wall-clock budget, so a slow runner or coverage instrumentation (about 40 times slower) doesn't fail it.
    expect(large.milliseconds / Math.max(small.milliseconds, 5)).toBeLessThan(40);
  }, 60_000);
});

describe("a hook and a cleanup", () => {
  it("a hook that fails with the secret, hard and soft", async () => {
    use();
    resetRegistry();
    const root = defineSuite(declared() as never);
    root.Before(({ env, ensure }: any) => ensure(env.TOKEN).toBe("x"));
    root.Before(({ env, ensure }: any) => ensure.soft(env.TOKEN).toBe("y"));
    root.Before(({ env }: any) => {
      throw caused(new Error(`hook failed for ${env.TOKEN}`), `cause ${env.TOKEN}`);
    });
    const built = build(root);
    for (const hook of built.hooks) {
      const error = await failure(() => hook.handler({ world: {} }));
      expect(leaks(error)).toEqual([]);
    }
  });

  it("a cleanup that fails with the secret, and several that do", async () => {
    use();
    resetRegistry();
    const root = defineSuite(declared() as never);
    root.Given("a look", ({ env, cleanup }: any) => {
      cleanup.add("first", () => { throw new Error(`first failed for ${env.TOKEN}`); });
      cleanup.add("second", () => { throw caused(new Error(`second failed for ${env.TOKEN}`), new Error(`inner ${env.TOKEN}`)); });
    });
    const built = build(root);
    const raw = {};
    await built.steps[0]?.handler(raw);
    const plan = built.environment["getPlan"]() as { hooksById: Map<string, { type: string; options: { order?: number }; handler: (c: unknown) => unknown }> };
    const last = [...plan.hooksById.values()].find((hook) => hook.type === "afterScenario" && hook.options.order === Number.MIN_SAFE_INTEGER);
    const error = await failure(() => last?.handler({ world: raw }));
    expect(leaks(error)).toEqual([]);
    expect(error.message).toContain(MASK);
  });
});

describe("AM5001 from what a scope runs as it ends", () => {
  const FEATURE = "Feature: Cafe\n  Rule: r\n    Scenario: a\n      Given an order\n";
  const toBeSignedWith = defineMatcher({ check: (actual: string, key: string) => ({ pass: actual === key }) });
  const forget = ({ env, ensure }: any): void => {
    void ensure(Promise.resolve("another key")).resolves.toBeSignedWith(env.TOKEN);
  };

  /** What the host is handed for a whole run of the feature, the end of the worker's and the run's scopes included. */
  const failuresOf = async (root: unknown): Promise<any[]> => {
    const thrown: unknown[] = [];
    await runFeature(root, FEATURE, root, thrown);
    try {
      await endEpoch(epochOf());
    } catch (error) {
      thrown.push(error);
    }
    return thrown;
  };

  const expectMasked = (thrown: any[]): void => {
    expect(thrown).toHaveLength(1);
    const [error] = thrown;
    expect(error.message).toContain("AM5001: un-awaited assertion 'resolves.toBeSignedWith'");
    expect(error.message).toContain(MASK);
    expect(leaks(error)).toEqual([]);
  };

  const suite = (extra: object): any => {
    use();
    resetRegistry();
    return defineSuite(declared({ assertions: { matchers: { toBeSignedWith } }, ...extra }) as never);
  };

  it.each(["scenario", "feature", "worker", "run"] as const)("in the teardown of a %s-scoped fixture", async (scope) => {
    let world: any;
    const root = suite({
      fixtures: ({ fixture }: any) => ({
        till: fixture(
          ({ cleanup }: any) => {
            cleanup.add("till", () => forget(world));
            return 1;
          },
          { scope }
        ),
      }),
    });
    root.Given("an order", (given: any) => {
      world = { env: given.env, ensure: given.ensure };
      void given.app.till;
    });

    expectMasked(await failuresOf(root));
  });

  it.each(["Before", "BeforeStep", "BeforeRule", "BeforeFeature", "BeforeAll", "BeforeRun"] as const)(
    "in a cleanup a %s hook added",
    async (hook) => {
      const root = suite({});
      root[hook]((world: any) => {
        world.cleanup.add("check the order", () => forget(world));
      });
      root.Given("an order", () => undefined);

      expectMasked(await failuresOf(root));
    }
  );

  // The host's end masks the whole of `endEpoch`; this asks the scopes themselves, so nothing between them and it is bare.
  it.each(["worker", "run"] as const)("at the end of the %s's own scope, before the host's door", async (scope) => {
    let world: any;
    const root = suite({
      fixtures: ({ fixture }: any) => ({
        till: fixture(
          ({ cleanup }: any) => {
            cleanup.add("till", () => forget(world));
            return 1;
          },
          { scope }
        ),
      }),
    });
    root.Given("an order", (given: any) => {
      world = { env: given.env, ensure: given.ensure };
      void given.app.till;
    });
    await build(root).steps[0]?.handler({});

    expectMasked([await failure(() => endEpoch(epochOf()))]);
  });

  it("in a cleanup a step added", async () => {
    const root = suite({});
    root.Given("an order", (world: any) => {
      world.cleanup.add("check the order", () => forget(world));
    });

    expectMasked(await failuresOf(root));
  });
});

describe("masks are not masked again", () => {
  it("leaves a mask that is already in the text as it is, and changes nothing that is not a secret", async () => {
    const error = await stepFailure(({ env, ensure }) => {
      ensure.soft(`already ${MASK} and ${env.TOKEN}`).toBe("a plain string, not a secret");
    });
    expect(error.message).toContain(`already ${MASK} and ${MASK}`);
    expect(error.message).toContain("a plain string, not a secret");
    expect(error.message).not.toContain(`${MASK.slice(0, -1)}${MASK}`);
    expect(error.failures[0].error.expected).toBe("a plain string, not a secret");
    expect(leaks(error)).toEqual([]);
  });
});
