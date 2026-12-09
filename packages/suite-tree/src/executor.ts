import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";

import {
  attach as attachToStep,
  createStepRuntime,
  onHostEnd,
  markScenarioPending,
  tryGetAttachmentContext,
  tryGetStepScope,
} from "@autometa/executor";
import { coordinateRunnerFeature, createRunner } from "@autometa/runner";

import { envOf, redact, redactBytes, redacting, skipReason } from "./env-runtime";
import { endedBeforeReady, invalid, stateUnavailable } from "./errors";
import { endCurrentEpoch, epochOf } from "./fixture-runtime";
import { ScopeStore, fixtureSurface, prepare, resolveFixture, type FixtureContext, type FixtureSurface, type Reader } from "./fixture-scopes";
import { getPackSlotRefs, setStepContext } from "./internal";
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

/** The hooks that run once per run or per worker (process-level), and where each runs. */
const PROCESS_HOOKS: Readonly<Record<string, { readonly level: "run" | "worker"; readonly when: "before" | "after" }>> = {
  BeforeRun: { level: "run", when: "before" },
  BeforeAll: { level: "worker", when: "before" },
  AfterAll: { level: "worker", when: "after" },
  AfterRun: { level: "run", when: "after" },
};

/** What a world is for: the scope of the code that holds it. A worker or run world has no scenario in it. */
type Level = "scenario" | "feature" | "worker" | "run";

/** What the worlds of one feature's environment share: where its feature-scoped fixtures live. */
interface Host {
  /** Replaced when the feature runs again in the same module (a test runner that repeats a file), because an ended store is closed for good. */
  featureStore: ScopeStore;
  readonly featureRaw: object;
  readonly featureChain: readonly NodeMeta[];
}

type Failure = { readonly message: string };

/** What the steps and hooks over one runner world share: the cleanups of the scenario and the current step's signal. */
interface Frame {
  readonly cleanups: { readonly label: string; readonly fn: () => unknown }[];
  /** The scenario's fixtures. It shares `cleanups`, so a fixture's teardown and a step's `cleanup.add` run in one order. */
  readonly store: ScopeStore;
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
  /** `feature` for the hooks that run once per feature file, `worker` and `run` for the process-level ones: no scenario holds state there. */
  readonly scope: Level;
  readonly soft: Failure[];
  readonly attachments: Promise<unknown>[];
  /** Aborts when the step or hook ends. A read of `signal` after that, even a late one, sees this one. */
  readonly controller: AbortController;
  ended: boolean;
}

/** The invocation a call belongs to follows the call's async context, so a late callback keeps its own. */
const invocations = new AsyncLocalStorage<Invocation>();

const ASYMMETRIC: unique symbol = Symbol("@autometa/suite-tree/asymmetric");
const JEST_ASYMMETRIC: unique symbol = Symbol.for("jest.asymmetricMatcher");
const PROPERTY_MATCHER: unique symbol = Symbol.for("@autometa/assertions/property-matcher");

interface Asymmetric {
  readonly [ASYMMETRIC]: true;
  describe(): string;
  matches(actual: unknown): boolean;
}

interface JestAsymmetric {
  readonly $$typeof: symbol;
  asymmetricMatch(actual: unknown): boolean;
  toString(): string;
  toAsymmetricMatcher?(): string;
}

interface PropertyMatcher {
  readonly [PROPERTY_MATCHER]: true;
  matchProperty(exists: boolean, value: unknown): boolean;
}

const isAsymmetric = (value: unknown): value is Asymmetric =>
  typeof value === "object" && value !== null && (value as Partial<Asymmetric>)[ASYMMETRIC] === true;

const isJestAsymmetric = (value: unknown): value is JestAsymmetric =>
  typeof value === "object" &&
  value !== null &&
  (value as Partial<JestAsymmetric>).$$typeof === JEST_ASYMMETRIC &&
  typeof (value as Partial<JestAsymmetric>).asymmetricMatch === "function";

const isPropertyMatcher = (value: unknown): value is PropertyMatcher =>
  typeof value === "object" &&
  value !== null &&
  (value as Partial<PropertyMatcher>)[PROPERTY_MATCHER] === true &&
  typeof (value as Partial<PropertyMatcher>).matchProperty === "function";

const isAnyAsymmetric = (value: unknown): boolean => isAsymmetric(value) || isJestAsymmetric(value);

const matchAsymmetric = (expected: unknown, actual: unknown): boolean =>
  isAsymmetric(expected) ? expected.matches(actual) : (expected as JestAsymmetric).asymmetricMatch(actual);

const isPlainRecord = (value: unknown): value is Record<PropertyKey, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const isNonBuiltInObject = (value: unknown): value is Record<PropertyKey, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  return !(
    value instanceof Date ||
    value instanceof RegExp ||
    value instanceof Map ||
    value instanceof Set ||
    value instanceof Error ||
    ArrayBuffer.isView(value) ||
    value instanceof ArrayBuffer
  );
};

/** The enumerable own keys of an object, the symbols' too: `isDeepStrictEqual` compares both. */
const ownKeys = (value: object): PropertyKey[] => [
  ...Object.keys(value),
  ...Object.getOwnPropertySymbols(value).filter((key) => Object.prototype.propertyIsEnumerable.call(value, key)),
];

/** Deep equality in which an `is.<matcher>(...)` on the expected side matches whatever passes it. */
const equals = (actual: unknown, expected: unknown, seen = new WeakMap<object, WeakSet<object>>()): boolean => {
  if (isAnyAsymmetric(expected)) {
    return matchAsymmetric(expected, actual);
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
      if (!isAnyAsymmetric(entry) && index in expected !== index in actual) {
        return false;
      }
      if (!equals(actual[index], entry, seen)) {
        return false;
      }
    }
    return true;
  }
  if (isPlainRecord(expected)) {
    const keys = ownKeys(expected);
    if (keys.some((key) => isPropertyMatcher(expected[key]))) {
      if (!isNonBuiltInObject(actual)) {
        return false;
      }
      const expectedSet = new Set<PropertyKey>(keys);
      for (const key of keys) {
        const exists = Object.prototype.hasOwnProperty.call(actual, key);
        const expVal = expected[key];
        if (isPropertyMatcher(expVal)) {
          if (!expVal.matchProperty(exists, exists ? actual[key] : undefined)) {
            return false;
          }
          continue;
        }
        if (!exists) {
          if (expVal !== undefined) {
            return false;
          }
          continue;
        }
        if (!equals(actual[key], expVal, seen)) {
          return false;
        }
      }
      for (const key of ownKeys(actual)) {
        if (expectedSet.has(key)) {
          continue;
        }
        if (actual[key] !== undefined) {
          return false;
        }
      }
      return true;
    }
    if (Object.getPrototypeOf(expected) === Object.prototype) {
      if (typeof actual !== "object" || actual === null || Array.isArray(actual)) {
        return false;
      }
      return (
        keys.length === ownKeys(actual).length &&
        keys.every((key) => key in actual && equals((actual as Record<PropertyKey, unknown>)[key], expected[key], seen))
      );
    }
  }
  return isDeepStrictEqual(actual, expected);
};

const frames = new WeakMap<object, Frame>();
/** The world of each node's chain over one runner world: a root hook and a group's step share `raw`, not a surface. */
const worlds = new WeakMap<object, Map<string, object>>();

const frameOf = (raw: object): Frame => {
  let frame = frames.get(raw);
  if (!frame) {
    const cleanups: Frame["cleanups"] = [];
    frame = {
      cleanups,
      store: new ScopeStore("scenario", "this scenario", cleanups),
      idle: { raw, world: {}, node: "root", scope: "scenario", soft: [], attachments: [], controller: new AbortController(), ended: false },
    };
    frames.set(raw, frame);
  }
  return frame;
};

/** Shows a value in a failure message; an `is.<matcher>(...)` inside it shows as the call that made it. */
const describe = (value: unknown): string => {
  try {
    const shown = JSON.stringify(value, (_key, entry: unknown) => {
      if (isAsymmetric(entry)) {
        return `is.${entry.describe()}`;
      }
      if (isJestAsymmetric(entry)) {
        return entry.toAsymmetricMatcher ? entry.toAsymmetricMatcher() : entry.toString();
      }
      return entry;
    });
    return typeof value === "string" ? JSON.stringify(value) : (shown ?? String(value));
  } catch {
    return String(value);
  }
};

const describeExpected = (expected: unknown): string =>
  isAsymmetric(expected)
    ? `is.${expected.describe()}`
    : isJestAsymmetric(expected)
      ? expected.toAsymmetricMatcher ? expected.toAsymmetricMatcher() : expected.toString()
      : describe(expected);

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
const treeWorld = (raw: object, chain: readonly NodeMeta[], level: Level, host: Host): object => {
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
  const world = buildWorld(raw, chain, level, host, {});
  byNode.set(nodePath, world);
  return world;
};

/** What a fixture's factory is given on top of a hook's world: the fixtures it may read, and a teardown of its own. */
interface FactoryParts {
  readonly surface?: FixtureSurface;
  readonly cleanup?: { add(label: string, fn: () => unknown): void };
  /** A factory's world belongs to no step: its `log` and `attach` go to the step that is running when it is built. */
  readonly shared?: true;
  /** A factory's `signal` is its scope's: it aborts when the scope ends, not when the step that read the fixture ends. */
  readonly signal?: AbortSignal;
}

/** What `prepare` needs to wait for the fixtures a handler names. */
const fixtureInfo = new WeakMap<object, { readonly context: FixtureContext; readonly view: NodeMeta["fixtures"]; readonly reader: Reader }>();

/**
 * Runs a handler after the asynchronous fixtures its text names are ready, so its synchronous reads find them. When
 * the step ended while it waited (its timeout came first), the handler is not started, because it would run after the
 * report, against a scenario that moved on, and the call fails with AM2520: for a process hook that failure is what every
 * later feature sees, instead of a set-up that quietly never ran.
 */
const runHandler = (
  world: object,
  invocation: Invocation,
  handler: (...args: never[]) => unknown,
  call: () => unknown
): unknown => {
  const info = fixtureInfo.get(world);
  if (info === undefined || (info.view.app.size === 0 && info.view.top.size === 0)) {
    return call();
  }
  return prepare(info.context, handler, info.view, info.reader).then(() => {
    if (invocation.ended) {
      throw endedBeforeReady(`the ${invocation.scope === "scenario" ? "step or hook" : `${invocation.scope}-scoped hook`} of "${invocation.node}"`);
    }
    return call();
  });
};

const buildWorld = (raw: object, chain: readonly NodeMeta[], level: Level, host: Host, parts: FactoryParts): object => {
  const nodePath = chain[chain.length - 1]?.path ?? "root";
  const frame = frameOf(raw);
  const invocation = (): Invocation => {
    const running = invocations.getStore();
    if (parts.shared === true) {
      return running ?? frame.idle;
    }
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
  define("state", level === "scenario" ? { value: stateObject(raw, chain) } : {
    get: (): never => {
      throw stateUnavailable(
        level === "feature"
          ? `state was read in a BeforeFeature or AfterFeature hook of "${nodePath}". State belongs to one scenario: use Before and After.`
          : `state was read where no scenario runs, in a ${level}-scoped hook or fixture of "${nodePath}". State belongs to one scenario: read it from a step, or from a Before and After hook.`
      );
    },
  });
  // Not enumerable, and read when a step asks: a node whose env is wrong fails with the report of every key at once.
  define("env", { enumerable: false, get: () => envOf(chain[chain.length - 1] as NodeMeta) });
  define("ensure", { value: ensure });
  define("is", { value: Object.freeze(is) });
  define("log", {
    value: (message: string) => {
      invocation().attachments.push(attachToStep(redact(String(message)), "text/x.cucumber.log+plain").catch(() => undefined));
    },
  });
  define("attach", {
    value: (name: string, data: unknown) => {
      const plain = typeof data === "string" || data instanceof Uint8Array ? data : JSON.stringify(data);
      // Bytes are searched for a secret as the text it is written in, and stay bytes; any other byte is written as it was.
      const text = typeof plain === "string" ? redact(plain) : plain instanceof Uint8Array ? redactBytes(plain) : plain;
      const mediaType =
        data instanceof Uint8Array ? "application/octet-stream" : typeof data === "string" ? "text/plain" : "application/json";
      invocation().attachments.push(attachToStep(text ?? "null", mediaType, { name: redact(name) }).catch(() => undefined));
    },
  });
  define("skip", {
    value: (reason: string): never => markScenarioPending(reason),
  });
  define("signal", { get: () => parts.signal ?? invocation().controller.signal });
  define("cleanup", {
    value: Object.freeze(
      parts.cleanup ?? {
        add: (label: string, fn: () => unknown) => {
          if (typeof fn !== "function") {
            throw invalid(`cleanup.add("${label}", fn) needs a function as its second argument.`);
          }
          // A worker or run hook's cleanups end with that scope; a scenario's or feature's with its own frame. A cleanup
          // added after the scope ended is refused (AM2516): nothing would run it.
          if (level === "worker" || level === "run") {
            epochOf()[level].addTeardown(label, fn);
            return;
          }
          // The cleanup of a step runs at the end of the scenario, after the step: it gets the step's node and scenario
          // back for the call (a fresh invocation, over the same world), so `state` and the handles of a node or a
          // pack still read the scenario they were written in. A callback the cleanup leaves behind is rejected as
          // any other once the cleanup is over, and a cleanup registered by a callback a step left behind gets no context.
          const owner = invocation();
          const restored = owner.ended || owner === frame.idle ? undefined : owner;
          frame.store.addTeardown(
            label,
            restored === undefined ? fn : () => withStep(restored.raw, restored.world, { node: restored.node, scope: restored.scope }, () => fn())
          );
        },
      }
    ),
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

  // The fixtures: `app` for the node's own, and the package fixtures at the top of the world. None is built until it is read.
  const context: FixtureContext = {
    store: (scope) => {
      if (scope === "scenario") {
        if (level !== "scenario") {
          throw invalid(`a ${level}-scoped world asked for a scenario fixture: a fixture reads only its own scope or a wider one.`);
        }
        return frame.store;
      }
      return scope === "feature" ? host.featureStore : epochOf()[scope];
    },
    world: (record, surface, cleanup, signal) => {
      const epoch = epochOf();
      const home = record.scope === "scenario" ? raw : record.scope === "feature" ? host.featureRaw : record.scope === "worker" ? epoch.workerRaw : epoch.runRaw;
      const at = chain.findIndex((node) => node.path === record.node);
      return buildWorld(home, at === -1 ? chain : chain.slice(0, at + 1), record.scope, host, { surface, cleanup, shared: true, signal });
    },
  };
  const reader: Reader = { label: `a step or hook of "${nodePath}"`, scope: level };
  const view = chain[chain.length - 1]?.fixtures ?? { app: new Map(), top: new Map() };
  const surface = parts.surface ?? fixtureSurface(context, view, reader);
  // Not enumerable: spreading or printing a world must not build every fixture it can reach.
  Object.defineProperty(world, "app", { enumerable: false, configurable: false, value: surface.app });
  for (const name of Object.getOwnPropertyNames(surface.top)) {
    Object.defineProperty(world, name, { enumerable: false, configurable: false, get: () => (surface.top as Record<string, unknown>)[name] });
  }
  if (level === "scenario") {
    const searchChains = (): readonly NodeMeta[] => {
      const seenNodes = new Set<NodeMeta>(host.featureChain);
      const all = [...host.featureChain];
      for (const node of chain) {
        if (!seenNodes.has(node)) {
          seenNodes.add(node);
          all.push(node);
        }
      }
      return all;
    };
    setStepContext(
      world,
      Object.freeze({
        node: nodePath,
        chain,
        featureChain: host.featureChain,
        raw,
        assertionMode: soft ? ("soft" as const) : ("hard" as const),
        fail(message: string): void {
          fail(message);
        },
        async resolveFixture(name: string, space?: "top" | "app"): Promise<unknown> {
          const record =
            space === "top"
              ? view.top.get(name)
              : space === "app"
                ? view.app.get(name)
                : (view.top.get(name) ?? view.app.get(name));
          if (record === undefined) {
            return undefined;
          }
          return await resolveFixture(context, record, reader);
        },
        docStringInfo: () => runtime.getDocstringInfo(),
        readResponseByPhrase(phrase: string) {
          const allNodes = searchChains();
          const seenSlots = slotsSeenBy(allNodes);
          for (const [, slot] of seenSlots) {
            if (slot.kind === "response" && slot.phrase === phrase) {
              return {
                value: scenarioStateOf(raw).read(slot),
                phrase,
                slotName: slot.name,
                owner: slot.owner?.path ?? nodePath,
                isPack: false,
              };
            }
          }
          for (const node of allNodes) {
            for (const pack of node.own.packs) {
              const packRefs = getPackSlotRefs(pack);
              for (const [slotName, slot] of Object.entries(pack.state)) {
                if (slot.kind === "response" && slot.phrase === phrase) {
                  const ref = packRefs?.get(slotName);
                  if (ref !== undefined) {
                    return {
                      value: scenarioStateOf(raw).read(ref),
                      phrase,
                      slotName,
                      owner: pack.name,
                      isPack: true,
                    };
                  }
                }
              }
            }
          }
          return undefined;
        },
        listResponsePhrases() {
          const phrases = new Set<string>();
          for (const node of searchChains()) {
            for (const slot of Object.values(node.own.state)) {
              if (slot.kind === "response" && slot.phrase !== undefined) {
                phrases.add(slot.phrase);
              }
            }
            for (const pack of node.own.packs) {
              for (const slot of Object.values(pack.state)) {
                if (slot.kind === "response" && slot.phrase !== undefined) {
                  phrases.add(slot.phrase);
                }
              }
            }
          }
          return [...phrases].sort();
        },
      })
    );
  }
  fixtureInfo.set(world, { context, view, reader });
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

/** Ends the fixtures of a scenario (or of a feature world) and runs what it registered, last first: every one runs, failures are reported together. */
const runCleanups = async (raw: object): Promise<void> => {
  const frame = frames.get(raw);
  if (!frame) {
    return;
  }
  await frame.store.end();
};

const withStep = async <T>(
  raw: object,
  world: object,
  where: { readonly node: string; readonly scope: Level },
  run: (invocation: Invocation) => Promise<T> | T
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
    const value = await invocations.run(invocation, async () => run(invocation));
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
  // The feature's own fixtures live from its first scenario to its AfterFeature hooks.
  const host: Host = { featureStore: new ScopeStore("feature", "this feature file"), featureRaw: {}, featureChain: chain };
  // The run and worker scopes belong to the process: a feature that can use them asks the host to end them after its last test.
  const usesProcessScopes =
    chain.some((node) => node.own.fixtures.length > 0) ||
    request.hooks.some((hook) => PROCESS_HOOKS[hook.hook] !== undefined) ||
    request.steps.some((step) => chainTo(step.owner).some((node) => node.own.fixtures.length > 0)) ||
    request.hooks.some((hook) => chainTo(hook.owner).some((node) => node.own.fixtures.length > 0));
  if (usesProcessScopes) {
    onHostEnd(() => redacting(endCurrentEpoch));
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

  // Whether this feature may run (D-31): decided once, when its first scenario starts. A scenario that does not meet
  // its node's `requires` is skipped before any hook or fixture runs: its hooks do nothing and its first step is pending.
  // A node whose env is wrong fails the same way every time, with the one report.
  let gate: { readonly reason: string | undefined } | { readonly error: unknown } | undefined;
  const mayRun = (): string | undefined => {
    if (gate === undefined) {
      try {
        const reason = skipReason(chain);
        if (reason === undefined) {
          envOf(chain[chain.length - 1] as NodeMeta);
        }
        gate = { reason };
      } catch (error) {
        gate = { error };
      }
    }
    if ("error" in gate) {
      throw gate.error;
    }
    return gate.reason;
  };

  // Cleanups run when the scenario ends, after the author's own After hooks (the lowest order runs last).
  environment.afterScenario(async ({ world }) => redacting(() => runCleanups(world as object)), { order: Number.MIN_SAFE_INTEGER });
  // A host may run the feature again in the same module (a runner that repeats a file): the feature-scoped fixtures of
  // the run before ended with it, so the next run starts with a store of its own, before anything reads it.
  environment.beforeFeature(
    () => {
      if (host.featureStore.ended) {
        host.featureStore = new ScopeStore("feature", "this feature file");
      }
    },
    { order: Number.MIN_SAFE_INTEGER }
  );
  // The feature's world lives from BeforeFeature to AfterFeature: what it collected runs after the feature's last
  // scenario and the author's AfterFeature hooks, the same way.
  environment.afterFeature(
    async ({ world }) =>
      redacting(async () => {
      // What the feature's hooks registered first, then the feature-scoped fixtures they could have read.
      const failures: unknown[] = [];
      for (const end of [() => runCleanups(world as object), () => host.featureStore.end()]) {
        try {
          await end();
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length === 1) {
        throw failures[0];
      }
      if (failures.length > 1) {
        throw new Error(`${failures.length} cleanups failed:\n${failures.map((error) => `  - ${(error as Error).message}`).join("\n")}`);
      }
    }),
    { order: Number.MIN_SAFE_INTEGER }
  );

  const steps = request.steps.map((registration: StepRegistration, position) => {
    const own = chain.find((node) => node.path === registration.node);
    const nodeChain = chainTo(own ?? registration.owner);
    const handler = (...received: unknown[]): unknown => {
      const reason = redacting(mayRun);
      if (reason !== undefined) {
        markScenarioPending(reason);
      }
      const raw = received[received.length - 1] as object;
      const parameters = received.slice(0, -1);
      const world = treeWorld(raw, nodeChain, "scenario", host);
      return redacting(() =>
        withStep(raw, world, { node: nodeChain[nodeChain.length - 1]?.path ?? "root", scope: "scenario" }, (invocation) =>
          runHandler(world, invocation, registration.handler, () => registration.handler.apply(world, [...parameters, world]))
        )
      );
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
    const processHook = PROCESS_HOOKS[registration.hook];
    if (processHook !== undefined) {
      return registerProcessHook(surface, host, registration, nodeChain, processHook);
    }
    const scope = registration.hook === "BeforeFeature" || registration.hook === "AfterFeature" ? "feature" : "scenario";
    const register = surface[HOOK_NAMES[registration.hook] as string] as unknown as (
      h: (context: { world: unknown }) => unknown,
      o?: object
    ) => object;
    return register(
      ({ world }) => {
        // A feature that does not meet its `requires` runs none of its hooks.
        if (redacting(mayRun) !== undefined) {
          return undefined;
        }
        const raw = world as object;
        const tree = treeWorld(raw, nodeChain, scope, host);
        return redacting(() =>
          withStep(raw, tree, { node: nodeChain[nodeChain.length - 1]?.path ?? "root", scope }, (invocation) =>
            runHandler(tree, invocation, registration.handler, () => registration.handler.apply(tree, [tree]))
          )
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

/** `BeforeRun`, `BeforeAll`, `AfterAll` and `AfterRun`: the runner has no such hook, so a feature hook stands for each. */
const registerProcessHook = (
  surface: Record<string, (...args: never[]) => unknown>,
  host: Host,
  registration: HookRegistration,
  nodeChain: readonly NodeMeta[],
  { level, when }: { readonly level: "run" | "worker"; readonly when: "before" | "after" }
): object => {
  const node = nodeChain[nodeChain.length - 1]?.path ?? "root";
  const run = async (): Promise<void> => {
    const epoch = epochOf();
    const raw = level === "run" ? epoch.runRaw : epoch.workerRaw;
    const tree = treeWorld(raw, nodeChain, level, host);
    await redacting(() =>
      withStep(raw, tree, { node, scope: level }, (invocation) =>
        runHandler(tree, invocation, registration.handler, () => registration.handler.apply(tree, [tree]))
      )
    );
  };
  const options = { ...optionsOf(registration.options), order: registration.options.order ?? Number.MIN_SAFE_INTEGER + (level === "run" ? 0 : 1) };
  // A hook of a node whose `requires` the profile does not meet is not run, and neither is its end: the node's features
  // are skipped before anything it sets up could start. A hook of a node above it, whose own `requires` are met, still runs.
  const gated = (): boolean => redacting(() => skipReason(nodeChain)) !== undefined;
  if (when === "before") {
    // Once per process: a later feature waits for the same outcome, so a failed set-up fails every feature that needs it.
    return (surface["beforeFeature"] as unknown as (h: () => unknown, o: object) => object)(() => {
      if (gated()) {
        return undefined;
      }
      const epoch = epochOf();
      let started = epoch.before.get(registration);
      if (started === undefined) {
        started = run();
        started.catch(() => undefined);
        epoch.before.set(registration, started);
      }
      return started;
    }, options);
  }
  // The hook ends with the process's scope, after the last feature: the feature only reports that it is owed.
  return (surface["afterFeature"] as unknown as (h: () => unknown, o: object) => object)(() => {
    if (gated()) {
      return;
    }
    const epoch = epochOf();
    if (!epoch.after.has(registration)) {
      epoch.after.set(registration, {
        level,
        run,
        order: registration.options.order ?? Number.MIN_SAFE_INTEGER,
        depth: nodeChain.length,
        sequence: getRegistry().registrations.indexOf(registration),
      });
    }
  }, options);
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
