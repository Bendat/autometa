import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";

import {
  attach as attachToStep,
  createStepRuntime,
  markScenarioPending,
  tryGetAttachmentContext,
  tryGetStepScope,
} from "@autometa/executor";
import { coordinateRunnerFeature, createRunner } from "@autometa/runner";

import { fixturesNotRunYet, hookScopeNotYet, invalid, stateUnavailable } from "./errors";
import { scenarioStateOf, slotsSeenBy } from "./scenario-state";
import {
  getRegistry,
  type EnvironmentRequest,
  type EnvironmentResult,
  type HookRegistration,
  type NodeMeta,
  type StepRegistration,
  type TreeExecutor,
} from "./registry";
import type { ParameterType } from "./types";

/**
 * Runs a tree. The collector hands over, for one feature, the steps it can see and the hooks of its nodes; this
 * registers them on an environment of the runner (the same one the builder makes), so every host, the standalone
 * runtime and the Messages stream run a tree the way they run a builder project. What differs is the world a
 * handler receives: it is built here from the node's declaration, not by a world factory the author wrote.
 */

/** The hooks that run once per run or per worker. They need the scoped world of the fixtures slice. */
const UNSCOPED = new Set(["BeforeRun", "AfterRun", "BeforeAll", "AfterAll"]);

type Failure = { readonly message: string };

/** What the steps and hooks over one runner world share: the cleanups of the scenario and the current step's signal. */
interface Frame {
  readonly cleanups: { readonly label: string; readonly fn: () => unknown }[];
  /** Where a call that arrives outside any running step or hook lands (a late callback, a helper run at load). */
  readonly idle: Invocation;
}

/**
 * What one step or hook collects as it runs: the failures of a soft node and the work it started. It is private to the
 * invocation, so a step the executor abandons after its timeout takes its pending assertions with it instead of
 * leaving them for the next hook to settle.
 */
interface Invocation {
  readonly raw: object;
  readonly world: object;
  /** The path of the node whose world this is. */
  readonly node: string;
  /** `feature` for the hooks that run once per feature file: no scenario holds state there. */
  readonly scope: "scenario" | "feature";
  readonly soft: Failure[];
  readonly attachments: Promise<unknown>[];
  /** Aborts when the step or hook ends. A read of `signal` after that, even a late one, sees this one. */
  readonly controller: AbortController;
  ended: boolean;
}

/** The invocation a call belongs to follows the call's async context, so a late callback keeps its own. */
const invocations = new AsyncLocalStorage<Invocation>();

const ASYMMETRIC: unique symbol = Symbol("@autometa/suite-tree/asymmetric");

interface Asymmetric {
  readonly [ASYMMETRIC]: true;
  describe(): string;
  matches(actual: unknown): boolean;
}

const isAsymmetric = (value: unknown): value is Asymmetric =>
  typeof value === "object" && value !== null && (value as Partial<Asymmetric>)[ASYMMETRIC] === true;

/** The enumerable own keys of an object, the symbols' too: `isDeepStrictEqual` compares both. */
const ownKeys = (value: object): PropertyKey[] => [
  ...Object.keys(value),
  ...Object.getOwnPropertySymbols(value).filter((key) => Object.prototype.propertyIsEnumerable.call(value, key)),
];

/** Deep equality in which an `is.<matcher>(...)` on the expected side matches whatever passes it. */
const equals = (actual: unknown, expected: unknown, seen = new WeakMap<object, WeakSet<object>>()): boolean => {
  if (isAsymmetric(expected)) {
    return expected.matches(actual);
  }
  if (typeof expected === "object" && expected !== null && typeof actual === "object" && actual !== null) {
    // A pair compared already is on the way down this path: a cycle, which agrees with itself.
    const partners = seen.get(expected) ?? new WeakSet<object>();
    if (partners.has(actual)) {
      return true;
    }
    partners.add(actual);
    seen.set(expected, partners);
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) {
      return false;
    }
    // By index, hole or not: `every` skips holes, which let a sparse array equal a dense one. A hole and a present
    // entry differ (an explicit `undefined` is present), unless the expected entry is an `is.<matcher>(...)`, which
    // judges whatever stands at that index.
    for (let index = 0; index < expected.length; index++) {
      const entry: unknown = expected[index];
      if (!isAsymmetric(entry) && index in expected !== index in actual) {
        return false;
      }
      if (!equals(actual[index], entry, seen)) {
        return false;
      }
    }
    return true;
  }
  if (typeof expected === "object" && expected !== null && Object.getPrototypeOf(expected) === Object.prototype) {
    if (typeof actual !== "object" || actual === null || Array.isArray(actual)) {
      return false;
    }
    const keys = ownKeys(expected);
    return (
      keys.length === ownKeys(actual).length &&
      keys.every((key) => key in actual && equals((actual as Record<PropertyKey, unknown>)[key], (expected as Record<PropertyKey, unknown>)[key], seen))
    );
  }
  return isDeepStrictEqual(actual, expected);
};

const frames = new WeakMap<object, Frame>();
/** The world of each node's chain over one runner world: a root hook and a group's step share `raw`, not a surface. */
const worlds = new WeakMap<object, Map<string, object>>();

const frameOf = (raw: object): Frame => {
  let frame = frames.get(raw);
  if (!frame) {
    frame = {
      cleanups: [],
      idle: { raw, world: {}, node: "root", scope: "scenario", soft: [], attachments: [], controller: new AbortController(), ended: false },
    };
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
const treeWorld = (raw: object, chain: readonly NodeMeta[], scope: "scenario" | "feature"): object => {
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
  const invocation = (): Invocation => {
    const running = invocations.getStore();
    return running !== undefined && running.raw === raw ? running : frame.idle;
  };
  const matchers = matchersOf(chain);
  const soft = modeOf(chain) === "soft";
  const fail = (message: string): void => {
    if (soft) {
      invocation().soft.push({ message });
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
          invocation().attachments.push(tracked);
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
          // The matcher started its work already: observe a rejection, so the diagnostic below is the only failure.
          outcome.catch(() => undefined);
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
  define("state", scope === "scenario" ? { value: stateObject(raw, chain) } : {
    get: (): never => {
      throw stateUnavailable(
        `state was read in a BeforeFeature or AfterFeature hook of "${nodePath}". State belongs to one scenario: use Before and After.`
      );
    },
  });
  define("ensure", { value: ensure });
  define("is", { value: Object.freeze(is) });
  define("log", {
    value: (message: string) => {
      invocation().attachments.push(attachToStep(String(message), "text/x.cucumber.log+plain").catch(() => undefined));
    },
  });
  define("attach", {
    value: (name: string, data: unknown) => {
      const text = typeof data === "string" || data instanceof Uint8Array ? data : JSON.stringify(data);
      const mediaType =
        data instanceof Uint8Array ? "application/octet-stream" : typeof data === "string" ? "text/plain" : "application/json";
      invocation().attachments.push(attachToStep(text ?? "null", mediaType, { name }).catch(() => undefined));
    },
  });
  define("skip", {
    value: (reason: string): never => markScenarioPending(reason),
  });
  define("signal", { get: () => invocation().controller.signal });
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

/**
 * `world.state`: a property for each slot the node sees, with property syntax (D-24). `state.has(name)` asks whether a
 * slot was set; it is not a slot's name. Writing a name that is not a slot fails, instead of adding a property.
 */
const stateObject = (raw: object, chain: readonly NodeMeta[]): object => {
  const slots = slotsSeenBy(chain);
  const scenario = scenarioStateOf(raw);
  // A callback a step left behind keeps that step's async context after the step ended: it must not write to the scenario.
  const live = (): void => {
    const running = invocations.getStore();
    if (running?.ended === true && running.raw === raw) {
      throw stateUnavailable("state was used by a callback that a step left behind, after the step ended. Finish the work before the step does.");
    }
  };
  const state: Record<string, unknown> = {};
  for (const [name, slot] of slots) {
    Object.defineProperty(state, name, {
      enumerable: false,
      configurable: false,
      get: () => {
        live();
        return scenario.read(slot);
      },
      set: (value: unknown) => {
        live();
        scenario.write(slot, value);
      },
    });
  }
  Object.defineProperty(state, "has", {
    enumerable: false,
    value: (name: string): boolean => {
      live();
      const slot = slots.get(name);
      if (slot === undefined) {
        throw invalid(
          `state.has("${String(name)}"): "${chain[chain.length - 1]?.path ?? "root"}" has no state slot of that name. ` +
            `Its slots are ${slots.size === 0 ? "none" : [...slots.keys()].join(", ")}.`
        );
      }
      return scenario.has(slot);
    },
  });
  return Object.preventExtensions(state);
};

/** After a step or a hook: wait for what it started, then report what a soft assertion collected. */
const settle = async (invocation: Invocation): Promise<void> => {
  const pending = invocation.attachments.splice(0);
  const outcomes = await Promise.allSettled(pending);
  const rejected = outcomes.find((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
  const failures = invocation.soft.splice(0);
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

/** What a step or hook that threw, or that the executor gave up on, leaves behind is dropped. */
const discard = (invocation: Invocation): void => {
  for (const pending of invocation.attachments.splice(0)) {
    pending.catch(() => undefined);
  }
  invocation.soft.splice(0);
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

const withStep = async <T>(
  raw: object,
  world: object,
  where: { readonly node: string; readonly scope: "scenario" | "feature" },
  run: () => Promise<T> | T
): Promise<T> => {
  const invocation: Invocation = { raw, world, node: where.node, scope: where.scope, soft: [], attachments: [], controller: new AbortController(), ended: false };
  // The step ends when its handler settles, or when the executor abandons a handler that overran its timeout (a
  // handler that never settles would never reach the `finally`), so the step-end finalizer ends it too: the signal
  // aborts and what the handler collected is dropped, not left for the next hook to settle.
  const end = (): void => {
    if (invocation.ended) {
      return;
    }
    invocation.ended = true;
    invocation.controller.abort();
  };
  tryGetStepScope()?.onStepEnd(() => {
    if (!invocation.ended) {
      discard(invocation);
    }
    end();
  });
  try {
    const value = await invocations.run(invocation, async () => run());
    // A handler the executor abandoned after its timeout may settle much later: the step is over, and so is its state.
    if (!invocation.ended) {
      await settle(invocation);
    }
    return value;
  } catch (error) {
    discard(invocation);
    throw error;
  } finally {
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
  for (const node of chain) {
    if (node.own.fixtures.length > 0) {
      throw fixturesNotRunYet(node.path);
    }
  }
  for (const hook of request.hooks) {
    if (UNSCOPED.has(hook.hook)) {
      throw hookScopeNotYet(hook.hook, hook.node);
    }
  }

  const definitionOf = (type: ParameterType, name: string) => ({
    name,
    pattern: [...type.regexp],
    transform: (value: unknown) => type.transformer(...(Array.isArray(value) ? (value as string[]) : [value as string])),
    useForSnippets: false,
    preferForRegexpMatch: false,
  });
  const parameterTypes = chain.flatMap((node) => node.own.parameterTypes.map((type) => definitionOf(type, type.name)));
  // A step of a node outside the feature's chain (global scoping) converts with the types its own chain declares. The
  // runner holds one registry for the feature, so each such type is registered under a name of its own, and the
  // step's expression is written with that name: a sibling's `{size}` and the feature's own stay apart.
  const chainPaths = new Set(chain.map((node) => node.path));
  const aliasNames = new Map<ParameterType, string>();
  const taken = new Set<string>(parameterTypes.map((type) => type.name));
  const aliasedExpression = (expression: string, owner: readonly NodeMeta[]): string => {
    const declared = new Map<string, ParameterType>();
    for (const level of owner) {
      if (!chainPaths.has(level.path)) {
        for (const type of level.own.parameterTypes) {
          declared.set(type.name, type);
        }
      }
    }
    if (declared.size === 0) {
      return expression;
    }
    let out = "";
    for (let at = 0; at < expression.length; at++) {
      const char = expression[at] as string;
      if (char === "\\") {
        out += char + (expression[at + 1] ?? "");
        at++;
        continue;
      }
      if (char === "{") {
        const end = expression.indexOf("}", at + 1);
        const type = end === -1 ? undefined : declared.get(expression.slice(at + 1, end));
        if (type !== undefined) {
          let alias = aliasNames.get(type);
          if (alias === undefined) {
            // A name the author gave a type (`@` is allowed in one) or an alias already made is not free.
            let counter = aliasNames.size + 1;
            while (taken.has(`${type.name}@${counter}`)) {
              counter++;
            }
            alias = `${type.name}@${counter}`;
            taken.add(alias);
            aliasNames.set(type, alias);
            parameterTypes.push(definitionOf(type, alias));
          }
          out += `{${alias}}`;
          at = end;
          continue;
        }
      }
      out += char;
    }
    return out;
  };
  const expressions = request.steps.map((registration) =>
    chain.some((node) => node.path === registration.node)
      ? registration.expression
      : aliasedExpression(registration.expression, chainTo(registration.owner))
  );
  const environment = createRunner<object>({
    worldFactory: async () => ({}),
    parameterTypes,
  });

  const surface = environment as unknown as Record<string, (...args: never[]) => unknown>;

  // Cleanups run when the scenario ends, after the author's own After hooks (the lowest order runs last).
  environment.afterScenario(async ({ world }) => runCleanups(world as object), { order: Number.MIN_SAFE_INTEGER });
  // The feature's world lives from BeforeFeature to AfterFeature: what it collected runs after the feature's last
  // scenario and the author's AfterFeature hooks, the same way.
  environment.afterFeature(async ({ world }) => runCleanups(world as object), { order: Number.MIN_SAFE_INTEGER });

  const steps = request.steps.map((registration: StepRegistration, position) => {
    const own = chain.find((node) => node.path === registration.node);
    const nodeChain = chainTo(own ?? registration.owner);
    const handler = (...received: unknown[]): unknown => {
      const raw = received[received.length - 1] as object;
      const parameters = received.slice(0, -1);
      const world = treeWorld(raw, nodeChain, "scenario");
      return withStep(raw, world, { node: nodeChain[nodeChain.length - 1]?.path ?? "root", scope: "scenario" }, () => registration.handler.apply(world, [...parameters, world]));
    };
    const timeout = registration.options.timeout;
    return (surface[KEYWORDS[registration.keyword]] as unknown as (e: string, h: typeof handler, o?: object) => object)(
      expressions[position] as string,
      handler,
      { ...optionsOf(registration.options), ...(timeout !== undefined ? { timeout } : {}) }
    );
  });

  const hooks = request.hooks.map((registration: HookRegistration) => {
    const own = chain.find((node) => node.path === registration.node);
    const nodeChain = chainTo(own ?? registration.owner);
    const scope = registration.hook === "BeforeFeature" || registration.hook === "AfterFeature" ? "feature" : "scenario";
    const register = surface[HOOK_NAMES[registration.hook] as string] as unknown as (
      h: (context: { world: unknown }) => unknown,
      o?: object
    ) => object;
    return register(
      ({ world }) => {
        const raw = world as object;
        const tree = treeWorld(raw, nodeChain, scope);
        return withStep(raw, tree, { node: nodeChain[nodeChain.length - 1]?.path ?? "root", scope }, () =>
          registration.handler.apply(tree, [tree])
        );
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
  // The world of the step or hook whose async context this is: it works in every hook, not only where the runner opens its own world context.
  registry.currentWorld = () => invocations.getStore()?.world;
  // The state of the scenario the running step or hook belongs to; a feature-scoped hook has none.
  registry.currentState = () => {
    const running = invocations.getStore();
    // A callback a step left behind keeps that step's context after the step ended: it reaches no scenario.
    return running === undefined || running.ended
      ? undefined
      : { node: running.node, state: running.scope === "scenario" ? scenarioStateOf(running.raw) : undefined };
  };
};

installExecutor();
