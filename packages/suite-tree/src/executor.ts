import { AsyncLocalStorage } from "node:async_hooks";
import { formatWithOptions } from "node:util";

import {
  attach as attachToStep,
  createStepRuntime,
  ExecutionTimeoutError,
  onHostEnd,
  markScenarioPending,
  tryGetAttachmentContext,
  tryGetStepScope,
  type HookLifecycleMetadata,
  type StepScope,
} from "@autometa/executor";
import { currentHostFixtures, relayingHook, reportProcessHookFailure, runHookScope, stepDeadline, withStringGroups } from "@autometa/executor/internal";
import { logMediaType, type LogLevel } from "@autometa/events";
import { ensure as baseEnsure, EnsureError } from "@autometa/assertions";
import { StepDataCancelledError } from "@autometa/gherkin";
import { coordinateRunnerFeature, createRunner } from "@autometa/runner";

import type { FacetRuntime } from "./define";
import { mediaTypeOf } from "./media-type";
import { envOf, outcomeOf, redact, redactBytes, redacting, skipReason } from "./env-runtime";
import { endedBeforeReady, FEATURE_LEVEL_HOOKS, invalid, runNotWhole, stateUnavailable } from "./errors";
import { endCurrentEpoch, epochOf, virtualUserOf } from "./fixture-runtime";
import { buildRunInfo, buildUnique, newNamedValues, type NamedValues } from "./world-identity";
import { ScopeStore, fixtureSurface, prepare, resolveFixture, runningFactory, type FixtureContext, type FixtureSurface, type Reader } from "./fixture-scopes";
import { getPackSlotRefs, setStepContext } from "./internal";
import { definePlaywrightMembers, playwrightFixturesOf } from "./playwright-members";
import { currentVirtualUser } from "./virtual-user";
import { resolveParameter, transformParameter } from "./parameter-world";
import { converterFunctions, readStepData, stepDataProblems, undeclaredStepData, undeclaredStepDataError, type ReadStepData } from "./step-data";

/** The parameter-type registry the runner holds, which a table's cell types are looked up in. */
type ParameterRegistry = Parameters<typeof readStepData>[2];
import { timeoutMilliseconds } from "./options";
import { PROCESS_HOOKS } from "./process-hooks";
import { scenarioStateOf, slotsSeenBy } from "./scenario-state";
import { buildAssertions } from "./world-assertions";
import { inTeardownOf } from "./teardown-progress";
import {
  getRegistry,
  type EnvironmentRequest,
  type EnvironmentResult,
  type BeforeRunOutcome,
  type FixtureRecord,
  type HookRegistration,
  type NodeMeta,
  type RunFixtureAddress,
  type RunLink,
  type StepRegistration,
  type TreeExecutor,
} from "./registry";
import type { AttachOptions, ExampleInfo, FeatureInfo, Logger, Outcome, ParameterType, RuleInfo, ScenarioInfo, ScenarioResultStatus, StepInfo } from "./types";

/**
 * Runs a tree. The collector hands over, for one feature, the steps it can see and the hooks of its nodes; this
 * registers them on an environment of the runner (the same one the builder makes), so every host, the standalone
 * runtime and the Messages stream run a tree the way they run a builder project. What differs is the world a
 * handler receives: it is built here from the node's declaration, not by a world factory the author wrote.
 */

/** What a world is for: the scope of the code that holds it. A vu, worker or run world has no scenario in it. */
type Level = "scenario" | "feature" | "vu" | "worker" | "run";

/** What the worlds of one feature's environment share: where its feature-scoped fixtures live. */
interface Host {
  /** The feature file the environment is for: it comes from the request, and from nowhere else. */
  readonly feature: FeatureInfo;
  /** Replaced when the feature runs again in the same module (a test runner that repeats a file), because an ended store is closed for good. */
  featureStore: ScopeStore;
  /** What `unique` made by name on the feature's worlds. It starts again with the store, when the feature runs again. */
  featureNames: NamedValues;
  readonly featureRaw: object;
  readonly featureChain: readonly NodeMeta[];
  /** Where the run is, when it is not this process (a standalone worker, D-147). */
  readonly run?: RunLink | undefined;
}

/** What the steps and hooks over one runner world share: the cleanups of the scenario and the current step's signal. */
interface Frame {
  readonly cleanups: { readonly label: string; readonly fn: () => unknown }[];
  /** The scenario's fixtures. It shares `cleanups`, so a fixture's teardown and a step's `cleanup.add` run in one order. */
  readonly store: ScopeStore;
  /** Where a call that arrives outside any running step or hook lands (a late callback, a helper run at load). */
  readonly idle: Invocation;
  /**
   * What `unique` made by name in the scenario, which every step, hook and fixture of the scenario reads. A rule's runner
   * world has a frame too, and these are the names of its `BeforeRule` and `AfterRule` hooks.
   */
  readonly named: NamedValues;
  /** When the first hook or step over this world began, before its body ran: `scenario.startedAt`. */
  readonly startedAt: number;
}

/**
 * What one step or hook collects as it runs: the work it started. It is private to the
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
  /** Whether the node is soft: its `ensure` collects failures, and the invocation fails with all of them when it ends. */
  readonly soft: boolean;
  /** Runs `fn` where this invocation collects the failures of a soft node's `ensure`. A hard invocation collects nothing. */
  collect: <R>(fn: () => R) => R;
  readonly attachments: Promise<unknown>[];
  /** The hook this invocation runs, when it is a hook: only `AfterStep` and `After` are told how things went. */
  readonly hook?: string | undefined;
  /** What the executor told the hook about the scenario and step it runs for (its context's `metadata`). */
  readonly meta?: HookLifecycleMetadata | undefined;
  /** Aborts when the step or hook ends. A read of `signal` after that, even a late one, sees this one. */
  readonly controller: AbortController;
  ended: boolean;
  /** When `overrun` ends this invocation, where it has a limit of its own. */
  readonly deadline?: number | undefined;
}

/** The invocation a call belongs to follows the call's async context, so a late callback keeps its own. */
const invocations = new AsyncLocalStorage<Invocation>();

const frames = new WeakMap<object, Frame>();
/** What the running step of a scenario declared and was given: read and converted before its handler runs, gone when it ends. */
const declaredData = new WeakMap<object, ReadStepData>();
/** The world of each node's chain over one runner world: a root hook and a group's step share `raw`, not a surface. */
const worlds = new WeakMap<object, Map<string, object>>();

const frameOf = (raw: object): Frame => {
  let frame = frames.get(raw);
  if (!frame) {
    const cleanups: Frame["cleanups"] = [];
    frame = {
      cleanups,
      store: new ScopeStore("scenario", "this scenario", cleanups),
      idle: { raw, world: {}, node: "root", scope: "scenario", soft: false, collect: (fn) => fn(), attachments: [], controller: new AbortController(), ended: false },
      named: newNamedValues(),
      startedAt: Date.now(),
    };
    frames.set(raw, frame);
  }
  return frame;
};

/** Relative to the project root, `/` between folders: a path written on Windows reads the same. */
const uriOf = (uri: string): string => uri.replace(/\\/gu, "/");

/** The executor says `skipped` for a step that called `skip(...)`; the tree says `pending`, and keeps `skipped` for a step that never started. */
const stepOutcomeOf = (status: "passed" | "failed" | "skipped"): Outcome => (status === "skipped" ? "pending" : status);

const matchersOf = (chain: readonly NodeMeta[]): Record<string, { check: (...args: unknown[]) => unknown }> => {
  const all: Record<string, { check: (...args: unknown[]) => unknown }> = {};
  for (const node of chain) {
    Object.assign(all, node.own.matchers);
  }
  return all;
};

const facetsOf = (chain: readonly NodeMeta[]): Record<string, FacetRuntime> => {
  const all: Record<string, FacetRuntime> = {};
  for (const node of chain) {
    Object.assign(all, node.own.facets as unknown as Record<string, FacetRuntime>);
  }
  return all;
};

const modeOf = (chain: readonly NodeMeta[]): "hard" | "soft" => chain[chain.length - 1]?.own.assertionMode ?? "hard";

/** The world a step or a hook receives, for one node's chain, over the runner's own world `raw`. */
const treeWorld = (raw: object, chain: readonly NodeMeta[], level: Level, host: Host, rule?: RuleInfo): object => {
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
  const world = buildWorld(raw, chain, level, host, rule === undefined ? {} : { rule });
  byNode.set(nodePath, world);
  return world;
};

/** What a fixture's factory is given on top of a hook's world: the fixtures it may read, and a teardown of its own. */
interface FactoryParts {
  readonly surface?: FixtureSurface;
  readonly cleanup?: { add(label: string, fn: () => unknown): void };
  /**
   * A factory's world belongs to no step: its `log` and `attach` go to the step that is running when it is built, and it
   * has no `step`, `table` or `docString` (D-108).
   */
  readonly shared?: true;
  /** A factory's `signal` is its scope's: it aborts when the scope ends, not when the step that read the fixture ends. */
  readonly signal?: AbortSignal;
  /** The rule a `BeforeRule` or `AfterRule` hook runs for: only the world of those hooks has `rule`. */
  readonly rule?: RuleInfo;
}

/** What `prepare` needs to wait for the fixtures a handler names. */
const fixtureInfo = new WeakMap<object, { readonly context: FixtureContext; readonly view: NodeMeta["fixtures"]; readonly reader: Reader }>();

/**
 * Runs a handler after the asynchronous fixtures its own text reads (`app.db`, `world.http`, a destructured key) are ready,
 * so its synchronous reads find them. Nothing else is waited for (D-106): a fixture named any other way (a string, a
 * comment) may or may not be created early, and one read from a helper is reached with `ready(name)`. When
 * the step ended while it waited (its timeout came first), the handler is not started, because it would run after the
 * report, against a scenario that moved on, and the call fails with AM2520: for a process hook that failure is what every
 * later feature sees, instead of a set-up that quietly never ran.
 */
const runHandler = (
  world: object,
  invocation: Invocation,
  handler: (...args: never[]) => unknown,
  call: () => unknown,
  // Other functions that run with the world as `this` before the handler (a step's data converters): their fixtures are prepared too.
  alsoReading: readonly ((...args: never[]) => unknown)[] = []
): unknown => {
  const info = fixtureInfo.get(world);
  if (info === undefined || (info.view.app.size === 0 && info.view.top.size === 0)) {
    return call();
  }
  const { context, view, reader } = info;
  return (async () => {
    await prepare(context, handler, view, reader);
    for (const converter of alsoReading) {
      await prepare(context, converter, view, reader);
    }
  })().then(() => {
    if (invocation.ended) {
      throw endedBeforeReady(`the ${invocation.scope === "scenario" ? "step or hook" : `${invocation.scope}-scoped hook`} of "${invocation.node}"`);
    }
    return call();
  });
};

/** Set where no step or hook can carry an entry (a run fixture a worker asked for): `log` writes to the terminal there. */
const printedLogs = new AsyncLocalStorage<boolean>();

/**
 * `log` (D-134): console-shaped. `log(...values)` is `info`; `log.debug`, `log.info`, `log.warn` and `log.error` take the same
 * arguments. Values are formatted as the console formats them (colourless, depth 4), then masked, and written as one
 * attachment of the step or hook that is running. The methods do not use `this`, so a logger can be handed to code that
 * calls `warn` on its own.
 */
const buildLogger = (invocation: () => Invocation): Logger => {
  const write = (level: LogLevel) => (...values: unknown[]): void => {
    const text = redact(formatWithOptions({ colors: false, depth: 4 }, ...values));
    if (printedLogs.getStore() === true) {
      console[level](text);
      return;
    }
    invocation().attachments.push(attachToStep(text, logMediaType({ level, source: "log" })).catch(() => undefined));
  };
  return Object.assign(write("info"), { debug: write("debug"), info: write("info"), warn: write("warn"), error: write("error") });
};

/**
 * A value from the run's process may hold a secret its factory read from env there. Resolving the env of the fixture's
 * node registers that node's secrets with this process's redactor too, whether or not anything here reads `env`.
 */
const registerSecretsOf = (node: string): void => {
  const meta = getRegistry().nodes.get(node);
  if (meta === undefined) {
    return;
  }
  try {
    envOf(meta);
  } catch {
    // A node whose env is incomplete still registers the secrets it has; the step that reads `env` says what is wrong.
  }
};

const buildWorld = (raw: object, chain: readonly NodeMeta[], level: Level, host: Host, parts: FactoryParts): object => {
  const nodePath = chain[chain.length - 1]?.path ?? "root";
  const frame = frameOf(raw);
  // Whose `vu` fixtures this world reads, taken as it is built: a world is built inside the iteration it serves, and a
  // teardown may read through it later. `undefined` outside a load, where the worker holds them.
  const user = currentVirtualUser();
  const invocation = (): Invocation => {
    const running = invocations.getStore();
    if (parts.shared === true) {
      return running ?? frame.idle;
    }
    return running !== undefined && running.raw === raw ? running : frame.idle;
  };
  const world: Record<string, unknown> = {};
  const { ensure, is } = buildAssertions(matchersOf(chain), facetsOf(chain), modeOf(chain), {
    track: (pending) => {
      invocation().attachments.push(pending);
    },
    collect: (fn) => invocation().collect(fn),
    // The running one, whichever world this `ensure` is from: a fixture's is used by the steps of its whole scope.
    signal: () => invocations.getStore()?.controller.signal,
    // A hook's own limit is kept here (`overrun`), a step's by the executor's step scope.
    deadline: () => invocations.getStore()?.deadline ?? stepDeadline(),
    world: () => world,
    scope: level,
  });

  const runtime = createStepRuntime(raw);
  const define = (name: string, descriptor: PropertyDescriptor): void => {
    Object.defineProperty(world, name, { enumerable: true, configurable: false, ...descriptor });
  };
  define("state", level === "scenario" ? { value: stateObject(raw, chain) } : {
    get: (): never => {
      throw stateUnavailable(
        level === "feature"
          ? `state was read in a ${FEATURE_LEVEL_HOOKS} hook of "${nodePath}". State belongs to one scenario: use Before and After.`
          : `state was read where no scenario runs, in a ${level}-scoped hook or fixture of "${nodePath}". State belongs to one scenario: read it from a step, or from a Before and After hook.`
      );
    },
  });
  // Not enumerable, and read when a step asks: a node whose env is wrong fails with the report of every key at once.
  define("env", { enumerable: false, get: () => envOf(chain[chain.length - 1] as NodeMeta) });
  define("ensure", { value: ensure });
  define("is", { value: Object.freeze(is) });
  define("log", { value: buildLogger(invocation) });
  // A world has a member where its type has it (D-108): what belongs to one scenario is on a scenario's worlds only, and
  // what belongs to one step is not on a fixture's world, which is built once and outlives the step that read it first.
  const ofScenario = level === "scenario";
  const ofStep = ofScenario && parts.shared !== true;
  const defineFor = (present: boolean, name: string, descriptor: PropertyDescriptor): void => {
    if (present) {
      define(name, descriptor);
    }
  };
  defineFor(ofScenario, "attach", {
    value: (name: string, data: unknown, options: AttachOptions = {}) => {
      const plain = typeof data === "string" || data instanceof Uint8Array ? data : JSON.stringify(data);
      // Bytes are searched for a secret as the text it is written in, and stay bytes; any other byte is written as it was.
      const text = typeof plain === "string" ? redact(plain) : plain instanceof Uint8Array ? redactBytes(plain) : plain;
      const mediaType = mediaTypeOf(name, data, options);
      // A file name is masked as a name is: it is shown to a reader the same way.
      const fileName = options.fileName === undefined ? {} : { fileName: redact(options.fileName) };
      invocation().attachments.push(attachToStep(text ?? "null", mediaType, { name: redact(name), ...fileName }).catch(() => undefined));
    },
  });
  defineFor(ofScenario, "skip", {
    value: (reason: string): never => markScenarioPending(reason),
  });
  define("signal", { get: () => parts.signal ?? invocation().controller.signal });
  // The run's identity is on every world, run setup included; the values only this scenario makes are on a scenario's.
  define("run", { value: buildRunInfo() });
  // On every world of worker scope or narrower (D-205), each scope with names of its own. A rule hook's world is
  // feature-level and has its own frame, so its names are the rule's.
  const names = (): NamedValues => {
    if (ofScenario || parts.rule !== undefined) {
      return frame.named;
    }
    // On the epoch, not in this module, so two copies of the package in one process read one worker's names.
    if (level === "vu") {
      return user === undefined ? (epochOf().vuNames ??= newNamedValues()) : (virtualUserOf(user).names ??= newNamedValues());
    }
    return level === "feature" ? host.featureNames : (epochOf().workerNames ??= newNamedValues());
  };
  defineFor(level !== "run", "unique", { value: buildUnique(names) });
  if (ofScenario) {
    // The scenario's node is the feature's, whatever node the step or hook that reads them is declared on.
    definePlaywrightMembers(world, host.featureChain, currentHostFixtures);
  }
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
            restored === undefined ? fn : () => withStep(restored.raw, restored.world, { node: restored.node, scope: restored.scope, soft: restored.soft }, () => fn())
          );
        },
      }
    ),
  });
  if (level === "feature" || level === "scenario") {
    define("feature", { value: host.feature });
  }
  if (parts.rule !== undefined) {
    define("rule", { value: parts.rule });
  }
  defineFor(ofScenario, "scenario", {
    get: () => {
      const running = invocation();
      const pickle = tryGetAttachmentContext()?.pickle;
      const known = running.meta?.scenario;
      const row = known?.example ?? runtime.currentStep?.example;
      const info: Record<string, unknown> = {
        name: pickle?.name ?? known?.name ?? runtime.currentStep?.scenario?.name ?? "",
        tags: Object.freeze([...(pickle?.tags ?? known?.tags ?? [])]),
        // A new Date for each read: a Date can be changed, and the next reader is owed the same moment.
        startedAt: new Date(frame.startedAt),
      };
      if (row !== undefined) {
        info["example"] = Object.freeze({ index: row.index, values: Object.freeze({ ...row.values }) } satisfies ExampleInfo);
      }
      // Only an After hook is told how the scenario went, and it is told what the Before hooks and steps did.
      if (running.hook === "After" && parts.shared !== true && known?.status !== undefined) {
        info["status"] = known.status satisfies ScenarioResultStatus;
        if ("error" in known) {
          info["error"] = known.error;
        }
      }
      return Object.freeze(info) as unknown as ScenarioInfo;
    },
  });
  defineFor(ofStep, "step", {
    get: () => {
      const running = invocation();
      const known = running.meta?.step;
      const pickleStep = tryGetAttachmentContext()?.step;
      const current = runtime.currentStep?.step;
      const info: Record<string, unknown> = {
        text: known?.text ?? pickleStep?.text ?? current?.text ?? "",
        // As written in the feature file; the parser keeps the space after the word.
        keyword: (known?.keyword ?? current?.keyword ?? pickleStep?.keyword ?? "").trim(),
        type: known?.type ?? current?.type ?? "unknown",
        line: known?.line ?? current?.source?.line ?? pickleStep?.location?.line ?? 0,
      };
      // Only an AfterStep hook is told how the step went. A step that called `skip` is pending: "skipped" is for a step that never started.
      if (running.hook === "AfterStep" && parts.shared !== true && known?.status !== undefined) {
        info["status"] = stepOutcomeOf(known.status);
        if ("error" in known) {
          info["error"] = known.error;
        }
      }
      return Object.freeze(info) as unknown as StepInfo;
    },
  });
  // The step's declared table and doc string, typed and converted, which are there while its handler runs. A step that
  // declares none has none (data-tables DT4): `undefined`, and the feature that gave it one failed before the handler.
  defineFor(ofStep, "table", { get: () => declaredData.get(raw)?.table });
  defineFor(ofStep, "docString", { get: () => declaredData.get(raw)?.docString });

  /** The runner world a fixture of `scope` is built over. */
  const homeOf = (scope: FixtureRecord["scope"]): object => {
    if (scope === "scenario") return raw;
    if (scope === "feature") return host.featureRaw;
    if (scope === "run") return epochOf().runRaw;
    return scope === "vu" && user !== undefined ? virtualUserOf(user).raw : epochOf().workerRaw;
  };
  // The fixtures: `app` for the node's own, and the package fixtures at the top of the world. None is built until it is read.
  const link = host.run;
  const context: FixtureContext = {
    ...(link === undefined
      ? {}
      : {
          remote: (record: FixtureRecord): Promise<unknown> => {
            registerSecretsOf(record.node);
            return link.read({ node: record.node, space: record.space, name: record.name, layer: record.layer });
          },
        }),
    store: (scope) => {
      if (scope === "scenario") {
        if (level !== "scenario") {
          throw invalid(`a ${level}-scoped world asked for a scenario fixture: a fixture reads only its own scope or a wider one.`);
        }
        return frame.store;
      }
      if (scope === "vu") {
        return user === undefined ? epochOf().worker : virtualUserOf(user).store;
      }
      return scope === "feature" ? host.featureStore : epochOf()[scope];
    },
    world: (record, surface, cleanup, signal) => {
      const home = homeOf(record.scope);
      const at = chain.findIndex((node) => node.path === record.node);
      return buildWorld(home, at === -1 ? chain : chain.slice(0, at + 1), record.scope, host, { surface, cleanup, shared: true, signal });
    },
  };
  const reader: Reader = { label: `a step or hook of "${nodePath}"`, scope: level };
  const view = chain[chain.length - 1]?.fixtures ?? { app: new Map(), top: new Map() };
  const surface = parts.surface ?? fixtureSurface(context, view, reader);
  // Not enumerable: spreading or printing a world must not build every fixture it can reach.
  Object.defineProperty(world, "app", { enumerable: false, configurable: false, value: surface.app });
  define("ready", { value: surface.ready });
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
        assertionMode: modeOf(chain),
        fail(message: string): void {
          // A check outside `ensure` (a mapped HTTP step) fails as an assertion does: thrown, or collected in a soft node.
          invocation().collect(() => (modeOf(chain) === "soft" ? baseEnsure.soft : baseEnsure)(undefined)).tap(() => {
            throw new EnsureError({ matcher: "check", message });
          });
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
        prepareFixtures(source: (...args: never[]) => unknown): Promise<void> | undefined {
          const info = fixtureInfo.get(world);
          return info === undefined ? undefined : prepare(info.context, source, info.view, info.reader);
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

/** After a step or a hook: wait for what it started, and fail with what it failed with. */
const settle = async (invocation: Invocation): Promise<void> => {
  const outcomes = await Promise.allSettled(invocation.attachments.splice(0));
  const rejected = outcomes.find((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
  if (rejected) {
    throw rejected.reason;
  }
};

/** What a step or hook that threw, or that the executor gave up on, leaves behind is dropped. */
const discard = (invocation: Invocation): void => {
  for (const pending of invocation.attachments.splice(0)) {
    pending.catch(() => undefined);
  }
};

/** Ends the fixtures of a scenario (or of a feature world) and runs what it registered, last first: every one runs, failures are reported together. */
const runCleanups = async (raw: object): Promise<void> => {
  const frame = frames.get(raw);
  if (!frame) {
    return;
  }
  await frame.store.end();
};

/**
 * Where a soft invocation collects: an `ensure.all` scope that stays open until the invocation ends, with a way to run
 * code inside it (the world's `ensure` makes its chains there, so a chain's failures go to this scope and nowhere else).
 * The imported `ensure` stays hard. `finish` ends the scope and throws what it collected (the assertions package's
 * aggregate, which lists the invocation's own error last), or the invocation's error as it is when nothing was collected.
 */
const openCollection = (): { readonly run: <R>(fn: () => R) => R; finish(outcome?: { readonly error: unknown }): Promise<void> } => {
  let end!: (outcome: { readonly failed: boolean; readonly error?: unknown }) => void;
  const ended = new Promise<{ readonly failed: boolean; readonly error?: unknown }>((resolve) => {
    end = resolve;
  });
  let run!: <R>(fn: () => R) => R;
  const done = baseEnsure.all(async () => {
    // Called synchronously, inside the scope: what runs through `run` later sees it.
    run = AsyncLocalStorage.snapshot();
    const outcome = await ended;
    if (outcome.failed) {
      throw outcome.error;
    }
  });
  // Observed now; `finish` is where the invocation meets what it rejected with.
  done.catch(() => undefined);
  return {
    run,
    finish: (outcome) => {
      end(outcome === undefined ? { failed: false } : { failed: true, error: outcome.error });
      return done;
    },
  };
};

/** A hook's own time limit, and the words its failure uses. */
interface HookTimeout {
  readonly milliseconds: number;
  /** `BeforeAll hook "warm cache" (file:line)`: what comes in front of `timed out after`. */
  readonly phrase: string;
}

/**
 * Fails with the hook's timeout when the work has not settled in time, as a hook that threw would fail. The hook's own
 * code cannot be cancelled: its result is abandoned, and its invocation ends (its `signal` aborts) in `withStep`'s finally.
 * The timer starts before the work does, so the part of the hook that runs before its first `await` counts too.
 */
const overrun = <T>(start: () => Promise<T>, timeout: HookTimeout): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timedOut = (): ExecutionTimeoutError => new ExecutionTimeoutError("hook", timeout.phrase, timeout.milliseconds, timeout.phrase);
    // The timer alone is not enough: the event loop's clock is cached for the tick, so a hook that blocks synchronously
    // and then awaits a short timer can have that timer fire first. The clock is read again when the work settles.
    const began = performance.now();
    const timer = setTimeout(() => reject(timedOut()), timeout.milliseconds);
    let work: Promise<T>;
    try {
      work = start();
    } catch (error) {
      clearTimeout(timer);
      reject(error);
      return;
    }
    work.then(
      (value) => {
        clearTimeout(timer);
        if (performance.now() - began > timeout.milliseconds) {
          reject(timedOut());
          return;
        }
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });

const withStep = async <T>(
  raw: object,
  world: object,
  where: {
    readonly node: string;
    readonly scope: Level;
    readonly soft: boolean;
    readonly hook?: string;
    readonly meta?: HookLifecycleMetadata | undefined;
    readonly timeout?: HookTimeout;
    /** A step or hook this one runs inside, in a scope of its own: when that one ends, this one has ended too. */
    readonly around?: StepScope | undefined;
  },
  run: (invocation: Invocation) => Promise<T> | T
): Promise<T> => {
  const invocation: Invocation = {
    raw, world, node: where.node, scope: where.scope, soft: where.soft, collect: (fn) => fn(), attachments: [], controller: new AbortController(), ended: false,
    hook: where.hook, meta: where.meta,
    deadline: where.timeout === undefined ? undefined : performance.now() + where.timeout.milliseconds,
  };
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
  const stepScope = tryGetStepScope();
  for (const enclosing of [stepScope, where.around]) {
    enclosing?.onStepEnd(() => {
      if (!invocation.ended) {
        discard(invocation);
      }
      end();
    });
  }
  try {
    const start = (): Promise<T> => invocations.run(invocation, async () => {
      // A soft node's `ensure` collects its failures here, not into the step's scope: the invocation fails with all of
      // them when it ends, from inside the redaction that wraps it, the handler's own error listed last when it threw.
      const collection = invocation.soft ? openCollection() : undefined;
      if (collection !== undefined) {
        invocation.collect = collection.run;
      }
      let value: T;
      try {
        value = await run(invocation);
        // A handler the executor abandoned after its timeout may settle much later: the step is over, and so is its state.
        if (!invocation.ended) {
          await settle(invocation);
        }
      } catch (error) {
        await collection?.finish({ error });
        throw error;
      }
      await collection?.finish();
      return value;
    });
    return await (where.timeout === undefined ? start() : overrun(start, where.timeout));
  } catch (error) {
    discard(invocation);
    throw error;
  } finally {
    end();
  }
};

const optionsOf = (options: { readonly tags?: string | undefined }) =>
  options.tags !== undefined && options.tags !== "" ? { tags: [options.tags] } : {};

/** Where a hook was written, as a person reads it: the file relative to the project root with `/` (the request says how), and the line. No column, as the project's other messages have none. */
type Place = { readonly file: string; readonly line?: number };

const placeOf = (source: { readonly file?: string; readonly line?: number } | undefined, fileOf: ((file: string) => string) | undefined): Place | undefined =>
  source?.file === undefined
    ? undefined
    : { file: uriOf(fileOf !== undefined ? fileOf(source.file) : source.file), ...(source.line ? { line: source.line } : {}) };

/** `Before hook "warm cache" (file:line)`, or `Before hook (file:line)` when the hook has no name: the tree's kind, the author's name, the author's line. */
const phraseOf = (registration: HookRegistration, place: Place | undefined): string => {
  const named = registration.options.name !== undefined ? `${registration.hook} hook "${registration.options.name}"` : `${registration.hook} hook`;
  return place === undefined ? named : `${named} (${place.file}${place.line !== undefined ? `:${place.line}` : ""})`;
};

/**
 * What the tree tells the executor about a hook it registers: the author's call site, so the hook's events point at the
 * author's line. The events carry the call site whole (file, line and column, as the executor words every hook's source,
 * for a tool to open), with `/` for the platform's separators (display only: the registration keeps the native path);
 * a failure's text is the tree's own, and names the place relative to the project.
 */
const hookIdentity = (registration: HookRegistration) =>
  registration.source !== undefined ? { source: registration.source.file !== undefined ? { ...registration.source, file: uriOf(registration.source.file) } : registration.source } : {};

/** A hook's own time limit, as `withStep` keeps it. */
const timeoutOf = (registration: HookRegistration, place: Place | undefined): HookTimeout | undefined =>
  registration.options.timeout === undefined ? undefined : { milliseconds: timeoutMilliseconds(registration.options.timeout), phrase: phraseOf(registration, place) };

/** The arguments of a runner hook call: `(name?, handler, options)`. A name is the hook's description. */
const hookCall = <H>(registration: HookRegistration, handler: H, options: object): [H, object] | [string, H, object] =>
  registration.options.name !== undefined ? [registration.options.name, handler, options] : [handler, options];

const HOOK_NAMES: Readonly<Record<string, "beforeScenario" | "afterScenario" | "beforeStep" | "afterStep" | "beforeFeature" | "afterFeature" | "beforeRule" | "afterRule">> = {
  Before: "beforeScenario",
  After: "afterScenario",
  BeforeStep: "beforeStep",
  AfterStep: "afterStep",
  BeforeFeature: "beforeFeature",
  AfterFeature: "afterFeature",
  BeforeRule: "beforeRule",
  AfterRule: "afterRule",
};

const KEYWORDS = { Given: "given", When: "when", Then: "then" } as const;

/** The feature the request is for, as the world reads it: frozen, with `/` between the folders of its uri. */
const featureInfoOf = (request: EnvironmentRequest): FeatureInfo =>
  Object.freeze({ name: request.feature.name, tags: Object.freeze([...request.feature.tags]), uri: uriOf(request.feature.uri) });

/** The rule a rule hook runs for, as the executor names it: the rule's name, and the tags its hooks' `tags` option is matched against. */
const ruleOf = (metadata: HookLifecycleMetadata | undefined): RuleInfo =>
  Object.freeze({ name: metadata?.targetScope?.name ?? "", tags: Object.freeze([...(metadata?.targetScope?.tags ?? [])]) });

/** The nodes whose fixtures a feature can reach: its chain, and the chain of the owner of each step and hook it sees. */
const nodesReaching = (request: EnvironmentRequest): ReadonlySet<NodeMeta> =>
  new Set([...request.chain, ...request.steps.flatMap((step) => chainTo(step.owner)), ...request.hooks.flatMap((hook) => chainTo(hook.owner))]);

const isRunScoped = (record: FixtureRecord): boolean => record.scope === "run";

const isRunHook = (hook: HookRegistration): boolean => PROCESS_HOOKS[hook.hook]?.level === "run";

/** The run-scoped fixtures in the views of the nodes the feature reaches, each once (a node's view holds the ones it inherits). */
const runFixturesReaching = (request: EnvironmentRequest): readonly FixtureRecord[] => {
  const records = new Set([...nodesReaching(request)].flatMap((node) => [...node.fixtures.app.values(), ...node.fixtures.top.values()]));
  return [...records].filter(isRunScoped);
};

const describeRunFixture = (record: FixtureRecord): string => `the run-scoped fixture "${record.name}" of "${record.node}"`;

/** `BeforeRun "licence" of "root" (src/suite.ts:27)`: the hook, its name when it has one, its node, and the author's line. */
const describeRunHook = (hook: HookRegistration, fileOf: ((file: string) => string) | undefined): string => {
  const place = placeOf(hook.source, fileOf);
  const name = hook.options.name !== undefined ? ` "${hook.options.name}"` : "";
  const where = place === undefined ? "" : ` (${place.file}${place.line !== undefined ? `:${place.line}` : ""})`;
  return `${hook.hook}${name} of "${hook.node}"${where}`;
};

/**
 * A run is everything one command runs (D-109), and a host whose process is not the whole run cannot honour it, so a
 * feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches does not load there (AM2534). This is
 * decided from what is declared, whatever the feature reads or its tags select, so it does not depend on what runs first.
 */
const refuseTheRunOnAHostThatIsNotWhole = (request: EnvironmentRequest): void => {
  const { host } = request;
  // A host that reaches the run elsewhere honours it (`FeatureHost.run`), as one whose process is the whole run does.
  if (host === undefined || host.wholeRun || host.run !== undefined) {
    return;
  }
  const declared = [
    ...runFixturesReaching(request).map(describeRunFixture),
    ...request.hooks.filter(isRunHook).map((hook) => describeRunHook(hook, request.fileOf)),
  ];
  if (declared.length > 0) {
    throw runNotWhole(host.name, request.feature.uri, declared, host.worker);
  }
};

/**
 * An argument of a parameter type with `resolve`, resolved when the step runs. The executor's events read `text` until it
 * is `settled`, by the symbol both packages know.
 */
const DEFERRED_ARGUMENT = Symbol.for("@autometa/suite-tree/deferred-argument");

interface DeferredParameter {
  readonly [DEFERRED_ARGUMENT]: true;
  readonly type: ParameterType;
  /** What the transformer returned, which may still be a promise. */
  readonly value: unknown;
  /** The captured text, for an event sent before the argument is resolved. */
  readonly text: unknown;
  settled?: { readonly value: unknown };
}

const deferParameter = (type: ParameterType, groups: readonly unknown[], value: unknown): DeferredParameter => ({
  [DEFERRED_ARGUMENT]: true,
  type,
  value,
  text: groups.length === 1 ? groups[0] : groups,
});

const isDeferred = (value: unknown): value is DeferredParameter =>
  typeof value === "object" && value !== null && DEFERRED_ARGUMENT in value;

/** Whether an argument is still to be resolved or awaited. */
const isUnsettled = (value: unknown): boolean =>
  isDeferred(value) || (typeof value === "object" && value !== null && typeof (value as { then?: unknown }).then === "function");

/** The step's arguments as its handler receives them: deferred ones resolved in order, and promises awaited. */
const convertParameters = async (parameters: readonly unknown[], world: object, signal: AbortSignal): Promise<unknown[]> => {
  const converted: unknown[] = [];
  for (const parameter of parameters) {
    if (signal.aborted) {
      throw new StepDataCancelledError();
    }
    if (!isDeferred(parameter)) {
      converted.push(await parameter);
      continue;
    }
    const value = await resolveParameter(parameter.type, parameter.value, world, () => signal.aborted);
    parameter.settled = { value };
    converted.push(value);
  }
  return converted;
};

/** Builds the environment one feature runs in. See the file's comment. */
export const createTreeEnvironment = (request: EnvironmentRequest): EnvironmentResult => {
  const { chain } = request;
  refuseTheRunOnAHostThatIsNotWhole(request);
  // The feature's own fixtures live from its first scenario to its AfterFeature hooks.
  const host: Host = {
    feature: featureInfoOf(request),
    featureStore: new ScopeStore("feature", "this feature file"),
    featureNames: newNamedValues(),
    featureRaw: {},
    featureChain: chain,
    run: request.host?.run,
  };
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
    transform: (value: unknown, context: { readonly world: unknown }) => {
      const groups = Array.isArray(value) ? (value as unknown[]) : [value];
      const transformed = transformParameter(type, groups);
      if (type.resolve === undefined) {
        return transformed;
      }
      // A table cell is read inside the step, with its world. A step's arguments are matched before the step starts.
      const signal = invocations.getStore()?.controller.signal;
      return fixtureInfo.has(context.world as object)
        ? resolveParameter(type, transformed, context.world, () => signal?.aborted === true)
        : deferParameter(type, groups, transformed);
    },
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
  // A RegExp step has no parameter types in its text, so it keeps its own pattern (as a copy whose groups are strings, D-100 1.2).
  const expressions = request.steps.map((registration) =>
    typeof registration.expression !== "string"
      ? withStringGroups(registration.expression)
      : chain.some((node) => node.path === registration.node)
        ? registration.expression
        : aliasedExpression(registration.expression, chainTo(registration.owner))
  );
  const environment = createRunner<object>({
    worldFactory: async () => ({}),
    parameterTypes,
  });

  const surface = environment as unknown as Record<string, (...args: never[]) => unknown>;

  // The types a step's table cells name are looked up where the step is declared. A step of the feature's own chain reads the
  // feature's registry; a step of a node outside it (global scoping) reads one of its owner's chain, so a cell type is the
  // owner's `drinkSize` and never the feature's own of the same name, or none. One registry per owner, made when first needed.
  const ownerRegistries = new Map<string, ParameterRegistry>();
  const registryOf = (registration: StepRegistration): ParameterRegistry => {
    if (chainPaths.has(registration.node)) {
      return environment.parameterRegistry;
    }
    let registry = ownerRegistries.get(registration.node);
    if (registry === undefined) {
      const types = chainTo(registration.owner).flatMap((node) => node.own.parameterTypes.map((type) => definitionOf(type, type.name)));
      registry = createRunner<object>({ worldFactory: async () => ({}), parameterTypes: types }).parameterRegistry;
      ownerRegistries.set(registration.node, registry);
    }
    return registry;
  };

  // Whether this feature may run (D-31): decided once, when its first scenario starts. A scenario that does not meet
  // its node's `requires` is skipped before any hook or fixture runs: its hooks do nothing and its first step is pending.
  // A node whose env is wrong fails the same way every time, with the one report.
  let gate: { readonly reason: string | undefined } | { readonly error: unknown } | undefined;
  const mayRun = (): string | undefined => {
    if (gate === undefined) {
      try {
        // The same answer `autometa env check` gives for the node: run, skip with a reason, or fail with the error.
        const outcome = outcomeOf(chain);
        if (outcome.status === "failed") {
          throw outcome.error;
        }
        gate = { reason: outcome.status === "skipped" ? outcome.reason : undefined };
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
        host.featureNames = newNamedValues();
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

  // A rule's world lives from its BeforeRule hooks to its AfterRule hooks: what it collected runs after the rule's last
  // scenario and the author's AfterRule hooks, as a feature's does. Registered only when a rule hook exists, so a feature
  // without one keeps its rules as the runner makes them, with no world of their own.
  if (request.hooks.some((hook) => hook.hook === "BeforeRule" || hook.hook === "AfterRule")) {
    environment.afterRule(async ({ world }) => redacting(() => runCleanups(world as object)), { order: Number.MIN_SAFE_INTEGER });
  }

  const steps = request.steps.map((registration: StepRegistration, position) => {
    const own = chain.find((node) => node.path === registration.node);
    const nodeChain = chainTo(own ?? registration.owner);
    const handler = (...received: unknown[]): unknown =>
      redacting(() => {
        const reason = mayRun();
        if (reason !== undefined) {
          markScenarioPending(reason);
        }
        const raw = received[received.length - 1] as object;
        const parameters = received.slice(0, -1);
        // First thing a step does: a table or doc string the feature gives a step that declares none (AM2302, AM2309).
        const given = createStepRuntime(raw);
        const presence = { hasTable: given.getDataTable() !== undefined, hasDocString: given.getDocstringInfo() !== undefined };
        const refusal = undeclaredStepDataError(
          undeclaredStepData({ keyword: registration.keyword, expression: registration.expression }, registration.options, presence)
        );
        if (refusal !== undefined) {
          throw refusal;
        }
        const world = treeWorld(raw, nodeChain, "scenario", host);
        return withStep(raw, world, { node: nodeChain[nodeChain.length - 1]?.path ?? "root", scope: "scenario", soft: modeOf(nodeChain) === "soft" }, (invocation) =>
          runHandler(world, invocation, registration.handler, async () => {
            // Awaited only when there is something to wait for, so other steps keep the stack a failure is reported with.
            const converted = parameters.some(isUnsettled) ? await convertParameters(parameters, world, invocation.controller.signal) : parameters;
            // Read through the declarations once the fixtures are ready, still inside the step: the step's timeout bounds the
            // conversion, and a converter that runs after the step ended is cancelled (its `signal`).
            const read = await readStepData(registration.options, { table: given.getDataTable()?.raw(), docString: given.getDocstringInfo() }, registryOf(registration), world, invocation.controller.signal);
            // A converter that settles after the step's timeout is not cancelled by its signal (a doc-string transformer or a
            // whole-table converter returns its result as it is), so the step is looked at again: an ended step publishes no
            // data and starts no handler, as when the step ended while its fixtures were being made.
            if (invocation.ended) {
              throw new StepDataCancelledError();
            }
            declaredData.set(raw, read);
            try {
              return await registration.handler.apply(world, [...converted, world]);
            } finally {
              declaredData.delete(raw);
            }
          }, [
            ...parameters.filter(isDeferred).map((parameter) => parameter.type.resolve as (...args: never[]) => unknown),
            // A table's columns name the types of the registry that reads it (`registryOf`).
            ...converterFunctions(registration.options, presence, (chainPaths.has(registration.node) ? chain : chainTo(registration.owner)).flatMap((node) => node.own.parameterTypes)),
          ])
        );
      });
    const { timeout, perf } = registration.options;
    return (surface[KEYWORDS[registration.keyword]] as unknown as (e: string | RegExp, h: typeof handler, o?: object) => object)(
      expressions[position] as string | RegExp,
      handler,
      { ...(timeout !== undefined ? { timeout } : {}), ...(perf !== undefined ? { perf } : {}) }
    );
  });

  const hooks = request.hooks.map((registration: HookRegistration) => {
    const own = chain.find((node) => node.path === registration.node);
    const nodeChain = chainTo(own ?? registration.owner);
    const processHook = PROCESS_HOOKS[registration.hook];
    const place = placeOf(registration.source, request.fileOf);
    if (processHook !== undefined) {
      return registerProcessHook(surface, host, registration, nodeChain, processHook, place);
    }
    const isRuleHook = registration.hook === "BeforeRule" || registration.hook === "AfterRule";
    const scope = isRuleHook || registration.hook === "BeforeFeature" || registration.hook === "AfterFeature" ? "feature" : "scenario";
    const register = surface[HOOK_NAMES[registration.hook] as string] as unknown as (...args: unknown[]) => object;
    // A feature's or a rule's end is part of a load's tear-down: a watched one says which hook it is in (D-228).
    const ending = registration.hook === "AfterFeature" || registration.hook === "AfterRule";
    const ended = { kind: "hook", name: registration.options.name ?? registration.hook } as const;
    const inPlace = (work: () => unknown): unknown => (ending ? inTeardownOf(ended, async () => await work()) : work());
    const handler = ({ world, metadata }: { world: unknown; metadata?: HookLifecycleMetadata }) =>
      inPlace(() => redacting(() => {
        // A feature that does not meet its `requires` runs none of its hooks.
        if (mayRun() !== undefined) {
          return undefined;
        }
        const raw = world as object;
        const tree = treeWorld(raw, nodeChain, scope, host, isRuleHook ? ruleOf(metadata) : undefined);
        const timeout = timeoutOf(registration, place);
        return withStep(raw, tree, { node: nodeChain[nodeChain.length - 1]?.path ?? "root", scope, soft: modeOf(nodeChain) === "soft", hook: registration.hook, meta: metadata, ...(timeout !== undefined ? { timeout } : {}) }, (invocation) =>
          runHandler(tree, invocation, registration.handler, () => registration.handler.apply(tree, [tree]))
        );
      }));
    return register(
      ...hookCall(registration, handler, {
        ...optionsOf(registration.options),
        ...(registration.options.order !== undefined ? { order: registration.options.order } : {}),
        ...hookIdentity(registration),
      })
    );
  });

  // What the Playwright host asks Playwright for, for every scenario of this feature (D-192). Other hosts ignore it.
  Object.defineProperty(environment, "playwrightFixtures", { value: playwrightFixturesOf(chain), enumerable: true });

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

/**
 * The mark on what a `BeforeRun` or `BeforeAll` hook threw, which says which hook threw it: the events of the feature hook
 * that stands for it cannot, and the scenarios it was setting up fail with its error. `@autometa/messages` reads it. A
 * global symbol, so the two packages agree without depending on each other.
 */
const FAILED_HOOK = Symbol.for("@autometa/suite-tree/failed-hook");

/**
 * Marks what was thrown with the hook that threw it. A value that is not an object holds no mark, so an `Error` that says
 * what it said takes its place; an object that takes no new property is left as it is.
 */
const markFailedHook = (thrown: unknown, registration: HookRegistration, place: Place | undefined): unknown => {
  const error = typeof thrown === "object" && thrown !== null ? thrown : new Error(String(thrown));
  if (!Object.isExtensible(error) || FAILED_HOOK in error) {
    return error;
  }
  const at = place === undefined ? undefined : `${place.file}${place.line !== undefined ? `:${place.line}` : ""}`;
  return Object.defineProperty(error, FAILED_HOOK, {
    value: Object.freeze({
      kind: registration.hook,
      ...(registration.options.name !== undefined ? { name: registration.options.name } : {}),
      ...(at !== undefined ? { source: at } : {}),
    }),
    // Not listed, so it is in no diff or serialised error; a masked copy of the error takes it with it.
    enumerable: false,
  });
};

/** `BeforeRun`, `BeforeAll`, `AfterAll` and `AfterRun`: the runner has no such hook, so a feature hook stands for each. */
const registerProcessHook = (
  surface: Record<string, (...args: never[]) => unknown>,
  host: Host,
  registration: HookRegistration,
  nodeChain: readonly NodeMeta[],
  { level, when }: { readonly level: "run" | "worker"; readonly when: "before" | "after" },
  place: Place | undefined
): object => {
  const node = nodeChain[nodeChain.length - 1]?.path ?? "root";
  // The hook's own time limit counts from when the hook starts, not from when each feature meets it: a late feature that
  // waits for a set-up that already overran sees the same failure, and the hook's `signal` aborts when it does.
  const timeout = timeoutOf(registration, place);
  const run = async (): Promise<void> => {
    const epoch = epochOf();
    const raw = level === "run" ? epoch.runRaw : epoch.workerRaw;
    const tree = treeWorld(raw, nodeChain, level, host);
    // The executor gives every hook it runs a scope; this one the tree runs itself, so it asks for the same: an
    // assertion the hook did not await fails it.
    const around = tryGetStepScope();
    await redacting(() =>
      runHookScope(() =>
        // Again inside the new scope, so that what it finds as it ends is masked too.
        redacting(() =>
          withStep(raw, tree, { node, scope: level, soft: modeOf(nodeChain) === "soft", around, ...(timeout !== undefined ? { timeout } : {}) }, (invocation) =>
            runHandler(tree, invocation, registration.handler, () => registration.handler.apply(tree, [tree]))
          )
        )
      )
    );
  };
  // The registered stand-in carries the hook's name and place, so its events and its catalogue entry name the hook; its time
  // limit is the hook's own (above), not the stand-in's.
  // A stand-in of a run hook is marked, so a process that runs the run's set-up and no scenario can pick it out. One that
  // only passes on what the hook did (it ran already, here or in the command's process) raises no hook event, so the run's
  // hook is written once however many features and workers meet it (`relays` says which run of the stand-in that is).
  const marked = <H extends object>(standIn: H, relays: () => boolean): H =>
    level === "run" ? relayingHook(Object.defineProperty(standIn, RUN_STAND_IN, { value: true }), () => gated() || relays()) : standIn;
  const options = { ...optionsOf(registration.options), ...hookIdentity(registration), order: registration.options.order ?? Number.MIN_SAFE_INTEGER + (level === "run" ? 0 : 1) };
  // A hook of a node whose `requires` the profile does not meet is not run, and neither is its end: the node's features
  // are skipped before anything it sets up could start. A hook of a node above it, whose own `requires` are met, still runs.
  const gated = (): boolean => skipReason(nodeChain) !== undefined;
  const link = host.run;
  if (link !== undefined && level === "run") {
    // The hook runs in the run's process (D-147 item 3), which is done with `BeforeRun` before this one starts. Here it
    // only fails the features it reaches, when it failed there: a hook that passed leaves nothing to do, and `AfterRun`
    // is all the other process's.
    if (when === "after") {
      return {};
    }
    const outcome = link.beforeRun(runHookKey(registration));
    if (outcome !== undefined && !("error" in outcome)) {
      return {};
    }
    return (surface["beforeFeature"] as unknown as (...args: unknown[]) => object)(
      ...hookCall(
        registration,
        relayingHook(
          () =>
            redacting(() => {
              if (gated()) {
                return;
              }
              throw outcome === undefined ? invalid(`${phraseOf(registration, place)} did not run in the command's process.`) : outcome.error;
            }),
          () => true
        ),
        options
      )
    );
  }
  if (when === "before") {
    // Once per process: a later feature waits for the same outcome, so a failed set-up fails every feature that needs it.
    return (surface["beforeFeature"] as unknown as (...args: unknown[]) => object)(
      ...hookCall(
        registration,
        marked(() =>
          redacting(() => {
            if (gated()) {
              return undefined;
            }
            const epoch = epochOf();
            let started = epoch.before.get(registration);
            if (started === undefined) {
              started = run().catch((error: unknown) => {
                throw markFailedHook(error, registration, place);
              });
              started.catch(() => undefined);
              epoch.before.set(registration, started);
            }
            return started;
          }),
          () => epochOf().before.has(registration)
        ),
        options
      )
    );
  }
  // The hook ends with the process's scope, after the last feature: the feature only reports that it is owed.
  return (surface["afterFeature"] as unknown as (...args: unknown[]) => object)(
    ...hookCall(
      registration,
      marked(() =>
        redacting(() => {
          if (gated()) {
            return;
          }
          const epoch = epochOf();
          if (!epoch.after.has(registration)) {
            epoch.after.set(registration, {
              level,
              ...(registration.options.name !== undefined ? { name: registration.options.name } : {}),
              // The process ends outside any feature, so a failure here is reported as the hook's own: a host that
              // cannot tie it to a scenario (the standalone run) says which hook it was.
              run: () =>
                run().catch(async (error: unknown) => {
                  await reportProcessHookFailure(error, {
                    kind: level === "run" ? "afterRun" : "afterAll",
                    ...(registration.options.name !== undefined ? { name: registration.options.name } : {}),
                    ...hookIdentity(registration),
                  });
                  throw error;
                }),
              order: registration.options.order ?? Number.MIN_SAFE_INTEGER,
              depth: nodeChain.length,
              sequence: getRegistry().registrations.indexOf(registration),
            });
          }
        }),
        () => epochOf().after.has(registration)
      ),
      options
    )
  );
};

/** Marks the handler that stands for a `BeforeRun` or `AfterRun` hook. A global symbol, so two copies of this package agree. */
const RUN_STAND_IN = Symbol.for("@autometa/suite-tree/run-stand-in");

/**
 * Whether a hook of an environment's plan stands for a `BeforeRun` or `AfterRun` hook: what the command's process runs of
 * a feature whose scenarios run on workers (D-147 item 3).
 */
export const isRunStandIn = (hook: { readonly handler: unknown }): boolean =>
  typeof hook.handler === "function" && (hook.handler as unknown as Record<symbol, unknown>)[RUN_STAND_IN] === true;

/**
 * A `BeforeRun` hook's key in every process of a run: its node, where it was written, its name, and which one it is of
 * those registered there (a loop registers several in one place, in one order).
 */
const runHookKey = (registration: HookRegistration): string => {
  const placeKey = (entry: HookRegistration): string =>
    JSON.stringify([entry.node, entry.hook, entry.source?.file ?? "", entry.source?.line ?? 0, entry.source?.column ?? 0, entry.options.name ?? ""]);
  const key = placeKey(registration);
  const same = getRegistry().registrations.filter((entry) => entry.kind === "hook" && placeKey(entry) === key);
  return `${key}#${same.indexOf(registration)}`;
};

const runHookLabel = (hook: HookRegistration): string =>
  `${hook.hook}${hook.options.name !== undefined ? ` "${hook.options.name}"` : ""} of "${hook.node}"`;

/** What became of the `BeforeRun` hooks this process has started, once each has settled: what its workers are told. */
export const beforeRunOutcomes = (): Promise<readonly BeforeRunOutcome[]> =>
  Promise.all(
    [...epochOf().before]
      .map(([registration, done]) => [registration as HookRegistration, done] as const)
      .filter(([registration]) => registration.hook === "BeforeRun")
      .map(([registration, done]) =>
        done.then(
          (): BeforeRunOutcome => ({ hook: runHookKey(registration) }),
          (error: unknown): BeforeRunOutcome => ({ hook: runHookKey(registration), label: runHookLabel(registration), error })
        )
      )
  );

/** A run fixture is read by no feature, so the world that builds one for a worker is for none. */
const NO_FEATURE: Host = {
  feature: Object.freeze({ name: "", tags: Object.freeze([]), uri: "" }),
  featureStore: new ScopeStore("feature", "no feature file"),
  featureNames: newNamedValues(),
  featureRaw: {},
  featureChain: [],
};

/**
 * Makes every `BeforeRun` hook that failed here fail the features still to run with `standIn`'s error instead of its own:
 * for a process that has said what the hook threw and then runs the features itself. Call once the hooks have settled.
 */
export const relayFailedBeforeRun = async (standIn: (hook: string) => Error): Promise<void> => {
  const { before } = epochOf();
  for (const [registration, done] of [...before]) {
    const hook = registration as HookRegistration;
    if (hook.hook !== "BeforeRun") {
      continue;
    }
    await done.catch(() => {
      const relayed = Promise.reject(standIn(runHookLabel(hook)));
      relayed.catch(() => undefined);
      before.set(registration, relayed);
    });
  }
};

/**
 * The value of a run fixture, built here on the first read, for a process of the run that asks for it (D-155 item 1): the
 * same instance, rule and failure a step or a run hook of this process reads.
 */
export const readRunFixture = async (address: RunFixtureAddress): Promise<unknown> => {
  const node = getRegistry().nodes.get(address.node);
  const record = node?.own.fixtures.find(
    (entry) => entry.name === address.name && entry.space === address.space && entry.layer === address.layer
  );
  if (node === undefined || record === undefined || record.scope !== "run") {
    throw invalid(`a worker asked for the run fixture "${address.name}" of "${address.node}", which this process does not have.`);
  }
  const world = treeWorld(epochOf().runRaw, chainTo(node), "run", NO_FEATURE);
  const { context } = fixtureInfo.get(world) as { readonly context: FixtureContext };
  return printedLogs.run(true, () =>
    redacting(() => runHookScope(() => redacting(() => resolveFixture(context, record, { label: "a worker", scope: "run" }))))
  );
};

const coordinate = (environment: object, options: Record<string, unknown>): unknown =>
  (coordinateRunnerFeature as unknown as (o: object) => unknown)({ environment, ...options });

const executor: TreeExecutor = { createEnvironment: createTreeEnvironment };

/** Installs the executor and the reader of the running world on the registry. Importing this module does it. */
export const installExecutor = (): void => {
  const registry = getRegistry();
  registry.executor = executor;
  registry.stepDataProblems = (registration, presence) =>
    stepDataProblems({ keyword: registration.keyword, expression: registration.expression }, registration.options, presence);
  // The step or hook whose async context this is, with its world, its node and whether it has ended: it works in every hook,
  // not only where the runner opens its own world context, and `current()` refuses what a step left behind (D-108).
  registry.currentStep = () => {
    const running = invocations.getStore();
    return running === undefined ? undefined : { world: running.world, node: running.node, ended: running.ended };
  };
  // The fixture whose factory this async context belongs to, while that factory runs: `current()` refuses there (D-107).
  registry.currentFactory = () => {
    const run = runningFactory();
    return run === undefined ? undefined : { name: run.record.name, scope: run.record.scope, node: run.record.node };
  };
  // The state of the scenario the running step or hook belongs to; a feature-scoped hook has none.
  registry.currentState = () => {
    // A factory wider than a scenario has no scenario, whichever step happened to read the fixture first (D-107).
    const building = runningFactory();
    if (building !== undefined && building.record.scope !== "scenario") {
      const { name, scope, node } = building.record;
      return { node, state: undefined, factory: { name, scope, node } };
    }
    const running = invocations.getStore();
    // A callback a step left behind keeps that step's context after the step ended: it reaches no scenario.
    return running === undefined || running.ended
      ? undefined
      : { node: running.node, state: running.scope === "scenario" ? scenarioStateOf(running.raw) : undefined };
  };
};

installExecutor();
