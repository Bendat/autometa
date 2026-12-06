import { isDeepStrictEqual } from "node:util";

import {
  attach as attachToStep,
  createStepRuntime,
  markScenarioPending,
  tryGetAttachmentContext,
  tryGetStepScope,
  tryGetWorld,
} from "@autometa/executor";
import { coordinateRunnerFeature, createRunner } from "@autometa/runner";

import { hookScopeNotYet, invalid } from "./errors";
import {
  getRegistry,
  type EnvironmentRequest,
  type EnvironmentResult,
  type HookRegistration,
  type NodeMeta,
  type StepRegistration,
  type TreeExecutor,
} from "./registry";

/**
 * Runs a tree. The collector hands over, for one feature, the steps it can see and the hooks of its nodes; this
 * registers them on an environment of the runner (the same one the builder makes), so every host, the standalone
 * runtime and the Messages stream run a tree the way they run a builder project. What differs is the world a
 * handler receives: it is built here from the node's declaration, not by a world factory the author wrote.
 */

/** The hooks that run once per run or per worker. They need the scoped world of the fixtures slice. */
const UNSCOPED = new Set(["BeforeRun", "AfterRun", "BeforeAll", "AfterAll"]);

type Failure = { readonly message: string };

interface Frame {
  readonly cleanups: { readonly label: string; readonly fn: () => unknown }[];
  readonly soft: Failure[];
  readonly attachments: Promise<unknown>[];
  step: AbortController;
}

const ASYMMETRIC: unique symbol = Symbol("@autometa/suite-tree/asymmetric");

interface Asymmetric {
  readonly [ASYMMETRIC]: true;
  describe(): string;
  matches(actual: unknown): boolean;
}

const isAsymmetric = (value: unknown): value is Asymmetric =>
  typeof value === "object" && value !== null && (value as Partial<Asymmetric>)[ASYMMETRIC] === true;

/** Deep equality in which an `is.<matcher>(...)` on the expected side matches whatever passes it. */
const equals = (actual: unknown, expected: unknown): boolean => {
  if (isAsymmetric(expected)) {
    return expected.matches(actual);
  }
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length && expected.every((entry, index) => equals(actual[index], entry));
  }
  if (typeof expected === "object" && expected !== null && Object.getPrototypeOf(expected) === Object.prototype) {
    if (typeof actual !== "object" || actual === null || Array.isArray(actual)) {
      return false;
    }
    const keys = Object.keys(expected);
    return (
      keys.length === Object.keys(actual).length &&
      keys.every((key) => key in actual && equals((actual as Record<string, unknown>)[key], (expected as Record<string, unknown>)[key]))
    );
  }
  return isDeepStrictEqual(actual, expected);
};

const frames = new WeakMap<object, Frame>();
/** The world of each node's chain over one runner world: a root hook and a group's step share `raw`, not a surface. */
const worlds = new WeakMap<object, Map<string, object>>();
/** The world of the step or hook running over `raw`, for `current()`. */
const active = new WeakMap<object, object>();

const frameOf = (raw: object): Frame => {
  let frame = frames.get(raw);
  if (!frame) {
    frame = { cleanups: [], soft: [], attachments: [], step: new AbortController() };
    frames.set(raw, frame);
  }
  return frame;
};

/** Shows a value in a failure message; an `is.<matcher>(...)` inside it shows as the call that made it. */
const describe = (value: unknown): string => {
  try {
    const shown = JSON.stringify(value, (_key, entry: unknown) => (isAsymmetric(entry) ? `is.${entry.describe()}` : entry));
    return typeof value === "string" ? JSON.stringify(value) : (shown ?? String(value));
  } catch {
    return String(value);
  }
};

const describeExpected = (expected: unknown): string =>
  isAsymmetric(expected) ? `is.${expected.describe()}` : describe(expected);

/** What a failed assertion is: a plain `Error` named for it, so reporters show its message as it is. */
class EnsureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssertionError";
  }
}

const matchersOf = (chain: readonly NodeMeta[]): Record<string, { check: (...args: unknown[]) => unknown }> => {
  const all: Record<string, { check: (...args: unknown[]) => unknown }> = {};
  for (const node of chain) {
    Object.assign(all, node.own.matchers);
  }
  return all;
};

const facetsOf = (chain: readonly NodeMeta[]): Record<string, object> => {
  const all: Record<string, object> = {};
  for (const node of chain) {
    Object.assign(all, node.own.facets);
  }
  return all;
};

const modeOf = (chain: readonly NodeMeta[]): "hard" | "soft" => chain[chain.length - 1]?.own.assertionMode ?? "hard";

const verdict = async (result: unknown): Promise<boolean> => {
  const settled = await result;
  return typeof settled === "object" && settled !== null && (settled as { pass?: unknown }).pass === true;
};

/** The world a step or a hook receives, for one node's chain, over the runner's own world `raw`. */
const treeWorld = (raw: object, chain: readonly NodeMeta[]): object => {
  const nodePath = chain[chain.length - 1]?.path ?? "root";
  let byNode = worlds.get(raw);
  if (!byNode) {
    byNode = new Map();
    worlds.set(raw, byNode);
  }
  const known = byNode.get(nodePath);
  if (known) {
    return known;
  }
  const frame = frameOf(raw);
  const matchers = matchersOf(chain);
  const soft = modeOf(chain) === "soft";
  const fail = (message: string): void => {
    if (soft) {
      frame.soft.push({ message });
      return;
    }
    throw new EnsureError(message);
  };

  const chainOf = (subject: unknown): Record<string, unknown> => {
    const members: Record<string, unknown> = {
      toBe: (expected: unknown) => {
        if (!Object.is(subject, expected)) {
          fail(`expected ${describe(subject)} to be ${describe(expected)}`);
        }
      },
      toEqual: (expected: unknown) => {
        if (!equals(subject, expected)) {
          fail(`expected ${describe(subject)} to equal ${describeExpected(expected)}`);
        }
      },
    };
    for (const [name, matcher] of Object.entries(matchers)) {
      members[name] = (...args: unknown[]) => {
        // A matcher may be asynchronous: the step waits for the verdict before it ends.
        const outcome = matcher.check(subject, ...args);
        if (outcome instanceof Promise) {
          const tracked = verdict(outcome).then((pass) => {
            if (!pass) {
              fail(`expected ${describe(subject)} to pass ${name}(${args.map(describe).join(", ")})`);
            }
          });
          // Observe a rejection now, so a step that awaits something else meanwhile raises no unhandled rejection;
          // the step still waits for `tracked` itself and fails with what it rejected with.
          tracked.catch(() => undefined);
          frame.attachments.push(tracked);
          return;
        }
        if ((outcome as { pass?: unknown } | null)?.pass !== true) {
          fail(`expected ${describe(subject)} to pass ${name}(${args.map(describe).join(", ")})`);
        }
      };
    }
    return members;
  };
  const ensure = Object.assign((subject: unknown) => chainOf(subject), facetsOf(chain));
  // `is.<matcher>(...args)` is a value for the expected side of `toEqual`: it stands for whatever passes the matcher.
  const is: Record<string, (...args: unknown[]) => unknown> = {};
  for (const [name, matcher] of Object.entries(matchers)) {
    is[name] = (...args: unknown[]) => ({
      [ASYMMETRIC]: true,
      describe: () => `${name}(${args.map(describe).join(", ")})`,
      matches: (actual: unknown): boolean => {
        const outcome = matcher.check(actual, ...args);
        if (outcome instanceof Promise) {
          throw invalid(`is.${name}(...) is used inside toEqual, which is synchronous, but the matcher "${name}" is asynchronous. Use ensure(value).${name}(...) instead.`);
        }
        return (outcome as { pass?: unknown } | null)?.pass === true;
      },
    });
  }

  const runtime = createStepRuntime(raw);
  const world: Record<string, unknown> = {};
  const define = (name: string, descriptor: PropertyDescriptor): void => {
    Object.defineProperty(world, name, { enumerable: true, configurable: false, ...descriptor });
  };
  define("ensure", { value: ensure });
  define("is", { value: Object.freeze(is) });
  define("log", {
    value: (message: string) => {
      frame.attachments.push(attachToStep(String(message), "text/x.cucumber.log+plain").catch(() => undefined));
    },
  });
  define("attach", {
    value: (name: string, data: unknown) => {
      const text = typeof data === "string" || data instanceof Uint8Array ? data : JSON.stringify(data);
      const mediaType =
        data instanceof Uint8Array ? "application/octet-stream" : typeof data === "string" ? "text/plain" : "application/json";
      frame.attachments.push(attachToStep(text ?? "null", mediaType, { name }).catch(() => undefined));
    },
  });
  define("skip", {
    value: (reason: string): never => markScenarioPending(reason),
  });
  define("signal", { get: () => frame.step.signal });
  define("cleanup", {
    value: Object.freeze({
      add: (label: string, fn: () => unknown) => {
        if (typeof fn !== "function") {
          throw invalid(`cleanup.add("${label}", fn) needs a function as its second argument.`);
        }
        frame.cleanups.push({ label, fn });
      },
    }),
  });
  define("scenario", {
    get: () => {
      const pickle = tryGetAttachmentContext()?.pickle;
      return { name: pickle?.name ?? runtime.currentStep?.scenario?.name ?? "", tags: [...(pickle?.tags ?? [])] };
    },
  });
  define("step", {
    get: () => ({ text: tryGetAttachmentContext()?.step?.text ?? runtime.currentStep?.step?.text ?? "" }),
  });
  define("table", { get: () => runtime.getDataTable() });
  define("docString", { get: () => runtime.getDocstring() });
  byNode.set(nodePath, world);
  return world;
};

/** After a step or a hook: wait for what it started, then report what a soft assertion collected. */
const settle = async (raw: object): Promise<void> => {
  const frame = frameOf(raw);
  const pending = frame.attachments.splice(0);
  const outcomes = await Promise.allSettled(pending);
  const rejected = outcomes.find((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
  const failures = frame.soft.splice(0);
  if (rejected) {
    throw rejected.reason;
  }
  if (failures.length === 1) {
    throw new EnsureError((failures[0] as Failure).message);
  }
  if (failures.length > 1) {
    throw new EnsureError(`${failures.length} assertions failed:\n${failures.map((entry) => `  - ${entry.message}`).join("\n")}`);
  }
};

/** What a step or hook that threw leaves behind is dropped, so it cannot fail the next one. */
const discard = async (raw: object): Promise<void> => {
  const frame = frameOf(raw);
  await Promise.allSettled(frame.attachments.splice(0));
  frame.soft.splice(0);
};

const runCleanups = async (raw: object): Promise<void> => {
  const frame = frames.get(raw);
  if (!frame) {
    return;
  }
  const errors: unknown[] = [];
  for (let entry = frame.cleanups.pop(); entry; entry = frame.cleanups.pop()) {
    try {
      await entry.fn();
    } catch (error) {
      errors.push(new Error(`cleanup "${entry.label}" failed: ${error instanceof Error ? error.message : String(error)}`));
    }
  }
  if (errors.length > 0) {
    throw errors.length === 1
      ? errors[0]
      : new Error(`${errors.length} cleanups failed:\n${errors.map((error) => `  - ${(error as Error).message}`).join("\n")}`);
  }
};

const withStep = async <T>(raw: object, world: object, run: () => Promise<T> | T): Promise<T> => {
  const frame = frameOf(raw);
  const controller = frame.step;
  let ended = false;
  // The signal aborts when the step ends, including when the executor abandons a handler that overran its timeout
  // (its `finally` would not run until the handler settled), so the step-end finalizer does it too.
  const end = (): void => {
    if (ended) {
      return;
    }
    ended = true;
    controller.abort();
    if (frame.step === controller) {
      frame.step = new AbortController();
    }
  };
  tryGetStepScope()?.onStepEnd(end);
  const before = active.get(raw);
  active.set(raw, world);
  try {
    const value = await run();
    // A handler the executor abandoned after its timeout may settle much later: the step is over, and so is its frame.
    if (!ended) {
      await settle(raw);
    }
    return value;
  } catch (error) {
    if (!ended) {
      await discard(raw);
    }
    throw error;
  } finally {
    if (active.get(raw) === world) {
      if (before) {
        active.set(raw, before);
      } else {
        active.delete(raw);
      }
    }
    end();
  }
};

const optionsOf = (options: { readonly tags?: string | undefined }) =>
  options.tags !== undefined && options.tags !== "" ? { tags: [options.tags] } : {};

const HOOK_NAMES: Readonly<Record<string, "beforeScenario" | "afterScenario" | "beforeStep" | "afterStep" | "beforeFeature" | "afterFeature">> = {
  Before: "beforeScenario",
  After: "afterScenario",
  BeforeStep: "beforeStep",
  AfterStep: "afterStep",
  BeforeFeature: "beforeFeature",
  AfterFeature: "afterFeature",
};

const KEYWORDS = { Given: "given", When: "when", Then: "then" } as const;

/** Builds the environment one feature runs in. See the file's comment. */
export const createTreeEnvironment = (request: EnvironmentRequest): EnvironmentResult => {
  const { chain } = request;
  for (const hook of request.hooks) {
    if (UNSCOPED.has(hook.hook)) {
      throw hookScopeNotYet(hook.hook, hook.node);
    }
  }

  const parameterTypes = chain.flatMap((node) =>
    node.own.parameterTypes.map((type) => ({
      name: type.name,
      pattern: [...type.regexp],
      transform: (value: unknown) => type.transformer(...(Array.isArray(value) ? (value as string[]) : [value as string])),
      useForSnippets: false,
      preferForRegexpMatch: false,
    }))
  );
  const environment = createRunner<object>({
    worldFactory: async () => ({}),
    parameterTypes,
  });

  const surface = environment as unknown as Record<string, (...args: never[]) => unknown>;

  // Cleanups run when the scenario ends, after the author's own After hooks (the lowest order runs last).
  environment.afterScenario(async ({ world }) => runCleanups(world as object), { order: Number.MIN_SAFE_INTEGER });

  const steps = request.steps.map((registration: StepRegistration) => {
    const own = chain.find((node) => node.path === registration.node);
    const nodeChain = own ? chainTo(own) : chain;
    const handler = (...received: unknown[]): unknown => {
      const raw = received[received.length - 1] as object;
      const parameters = received.slice(0, -1);
      const world = treeWorld(raw, nodeChain);
      return withStep(raw, world, () => registration.handler.apply(world, [...parameters, world]));
    };
    const timeout = registration.options.timeout;
    return (surface[KEYWORDS[registration.keyword]] as unknown as (e: string, h: typeof handler, o?: object) => object)(
      registration.expression,
      handler,
      { ...optionsOf(registration.options), ...(timeout !== undefined ? { timeout } : {}) }
    );
  });

  const hooks = request.hooks.map((registration: HookRegistration) => {
    const own = chain.find((node) => node.path === registration.node);
    const nodeChain = own ? chainTo(own) : chain;
    const register = surface[HOOK_NAMES[registration.hook] as string] as unknown as (
      h: (context: { world: unknown }) => unknown,
      o?: object
    ) => object;
    return register(
      ({ world }) => {
        const raw = world as object;
        const tree = treeWorld(raw, nodeChain);
        return withStep(raw, tree, () => registration.handler.apply(tree, [tree]));
      },
      {
        ...optionsOf(registration.options),
        ...(registration.options.order !== undefined ? { order: registration.options.order } : {}),
      }
    );
  });

  Object.defineProperty(environment, "coordinateFeature", {
    value: (options: Record<string, unknown>) => coordinate(environment, options),
    enumerable: true,
    configurable: true,
  });

  return { environment, steps, hooks };
};

const chainTo = (node: NodeMeta): NodeMeta[] => {
  const nodes: NodeMeta[] = [];
  for (let current: NodeMeta | undefined = node; current !== undefined; current = current.parent) {
    nodes.unshift(current);
  }
  return nodes;
};

const coordinate = (environment: object, options: Record<string, unknown>): unknown =>
  (coordinateRunnerFeature as unknown as (o: object) => unknown)({ environment, ...options });

const executor: TreeExecutor = { createEnvironment: createTreeEnvironment };

/** Installs the executor and the reader of the running world on the registry. Importing this module does it. */
export const installExecutor = (): void => {
  const registry = getRegistry();
  registry.executor = executor;
  registry.currentWorld = () => {
    const raw = tryGetWorld<object>();
    return raw === undefined ? undefined : active.get(raw);
  };
};

installExecutor();
