import { DiagnosticError } from "@autometa/errors";

/**
 * Codes of the `AM25xx` family, "suite tree". See the error-code reference for each.
 *
 * - `AM2502`: the declaration is not valid (a name, a slot, a value of the wrong kind), or `current()` is called where there is no step's world: outside a step or hook, while a fixture's factory runs, after its step ended, or in a step of a node that is not its own or below it.
 * - `AM2504`: the project collector's (`@autometa/project`): a node the config lacks.
 * - `AM2507`: a state slot is read in a scenario before anything set it.
 * - `AM2508`: a state slot is named `has`, which `state.has(...)` uses.
 * - `AM2509`: a node redeclares an inherited state slot as another kind of slot, or with another phrase.
 * - `AM2510`: state is used where there is no scenario to hold it, or from a node that does not see the slot; or a facet
 *   uses its context's `attach`, `skip`, `scenario`, `feature` or `unique` in a scope that has none.
 * - `AM2511`: a fixture's name is taken, reserved, not a plain identifier or missing: redeclared without `override(...)`, in two layers, or overridden where nothing is inherited.
 * - `AM2512`: an `override(...)` names a narrower scope than the fixture it replaces.
 * - `AM2513`: a fixture (or a hook) reads a fixture of a narrower scope.
 * - `AM2514`: a fixture is read from a layer that cannot see it (its own, a later one, or itself), or `ready(name)` names one the reader does not see.
 * - `AM2515`: a fixture's factory threw, returned something that rejected, or never finished before its scope ended.
 * - `AM2516`: a fixture is read, or a cleanup is registered, after the scope that holds it ended.
 * - `AM2517`: a fixture with an asynchronous factory is read before it is ready.
 * - `AM2518`: a fixture reads a name that its own layer overrides (D-85).
 * - `AM2520`: a step or hook ended (its timeout) while the fixtures it names were being prepared, so its handler was not run.
 * - `AM2521`, `AM2524`: `@autometa/env`'s: an env declaration is not valid, or a node's env could not be resolved.
 * - `AM2522`: a node's `requires` is not valid: not a name or a list of keys of its env.
 * - `AM2523`: a `requires` names a requirement set the config does not define.
 * - `AM2525`: a `requires` is not met and the profile says `onMissing: "fail"`.
 * - `AM2527`: two different step packs with one name on a node's chain.
 * - `AM2528`: a step pack is attached to a node that lacks something it needs (the run-time form of the compile error).
 * - `AM2529`: two response slots in one node chain share a phrase (Q-94, D-90).
 * - `AM2533`: a second `defineSuite()` from another file, while the registry holds a root (one root per project; exit code 3).
 * - `AM2534`: a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches a feature on a host whose process is not the whole run (D-109).
 * - `AM2535`: a `run`-scoped fixture's value is not data: it holds a function, a class instance or another thing that cannot be copied to every worker (D-155).
 * - `AM2536`: `unique.int()` has no integer left for the worker (its range is used up, or its number is beyond the ranges a run is split into).
 * - `AM2538`: on Playwright, `page` or `context` is read in a scenario whose node does not list it in `playwright` (D-192).
 * - `AM2539`: one of Playwright's fixtures (`page`, `context`, `request`, `browserName`) is read on another host.
 */
export type SuiteTreeErrorCode =
  | "AM2502" | "AM2507" | "AM2508" | "AM2509" | "AM2510"
  | "AM2511" | "AM2512" | "AM2513" | "AM2514" | "AM2515" | "AM2516" | "AM2517" | "AM2518" | "AM2520"
  | "AM2522" | "AM2523" | "AM2525" | "AM2527" | "AM2528" | "AM2529" | "AM2533" | "AM2534" | "AM2535" | "AM2536" | "AM2538" | "AM2539";

/** The exit code of a load error (`@autometa/project`'s `LOAD_ERROR_EXIT_CODE`), which AM2533 is. */
const LOAD_ERROR_EXIT_CODE = 3;

/**
 * A diagnostic of the suite tree. `exitCode` is set on an error that stops a command that loads the project: 3 for
 * AM2533, the load error. The message is `AM25xx: text`, and `detail` is the text.
 */
export class SuiteTreeError extends DiagnosticError {
  // Narrowed and assigned after `super`, not `declare`d: Playwright's Babel transform rejects `declare` fields.
  readonly code: SuiteTreeErrorCode;

  constructor(code: SuiteTreeErrorCode, message: string, exitCode?: number) {
    super(code, message, exitCode === undefined ? {} : { exitCode });
    this.code = code;
    this.name = "SuiteTreeError";
  }
}

export function invalid(message: string): SuiteTreeError {
  return new SuiteTreeError("AM2502", message);
}

/**
 * A step was registered with `tags` (D-98). Nodes and step packs both refuse it; `where` says which step, for example
 * `Given("a slow cup") on "shop"` or `Given("a slow cup") in the step pack "cafe"`.
 */
export function stepTagsRefused(where: string): SuiteTreeError {
  return invalid(`${where}: Steps don't take tags. Put the step on the group or module it belongs to, or use a hook with \`tags\`.`);
}


/** A state slot is read in a scenario before anything set it (D-24). `hint` names the steps that assign it, when they could be found. */
export function stateUnset(slot: string, owner: string, phrase: string | undefined, hint: string, ownerKind: "node" | "step pack" = "node"): SuiteTreeError {
  const named = phrase === undefined ? `"${slot}"` : `"${slot}" ("${phrase}")`;
  return new SuiteTreeError(
    "AM2507",
    `State slot ${named} of ${ownerKind === "node" ? "" : "the step pack "}"${owner}" was read before anything set it in this scenario.${hint} ` +
      `If it is legitimately absent, check state.has("${slot}") first.`
  );
}

/** A state slot is named `has`. */
export function stateNameReserved(node: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2508",
    `state: "has" is reserved on "${node}": state.has(name) uses it to ask whether a slot was set. Pick another name for the slot.`
  );
}

/** A node redeclares an inherited slot as another kind, or as a response with another phrase. */
export function stateConflict(slot: string, node: string, owner: string, was: string, now: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2509",
    `state: "${slot}" on "${node}" is inherited from "${owner}" as ${was}, and redeclared as ${now}. ` +
      "A slot may be redeclared only as the same kind of slot (and, for a response, with the same phrase). Use the inherited slot, or pick another name."
  );
}

/** The hooks that run for a feature file or a rule, where no scenario holds state: how the messages about them say so. */
export const FEATURE_LEVEL_HOOKS = "BeforeFeature, AfterFeature, BeforeRule or AfterRule";

/** `current()` was called while a fixture's factory runs (D-107). */
export function currentInFactory(path: string, fixture: string, owner: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2502",
    `current() on "${path}" was called while the fixture "${fixture}" of "${owner}" was being created. ` +
      `current() is the world of the running step or hook, and a factory is neither: the step's world would let the fixture read what its own world refuses ` +
      `(a fixture of a narrower scope, or of its own or a later layer). The factory is handed its world: use that one, and pass it to a helper that needs it.`
  );
}

/** `current()` was called by something that outlived its step or hook (D-108). */
export function currentAfterStep(path: string, node: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2502",
    `current() on "${path}" was called after the step or hook of "${node}" that the call belongs to had ended: by a callback the step left behind ` +
      `(a promise nobody awaited, a timer), or by a listener on something that was opened while it ran. current() is the world of the running step, ` +
      `and from here there is no telling which step that is. Await the work before the step ends, and give a listener what it needs when you register it.`
  );
}

/** `current()` of one node was called while a step or hook of a node that is not it, or below it, runs (E4, D-108). */
export function currentOfOtherNode(path: string, node: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2502",
    `current() on "${path}" was called while a step or hook of "${node}" was running. It is typed as the world of "${path}", and the running step has the world of "${node}", ` +
      `which is not "${path}" or a node below it: what "${path}" declares (its fixtures, its overrides, its state) is not in that world. ` +
      `A step or hook has the world of the node that declares it, whichever feature it runs in. Call the current() of that node or of one above it: the root's serves every step.`
  );
}

/** A state handle was called in the factory of a fixture wider than a scenario (D-107): the fixture has no scenario, and outlives the one that read it first. */
export function stateInFactory(label: string, factory: { readonly name: string; readonly scope: string; readonly node: string }): SuiteTreeError {
  return stateUnavailable(
    `${label} was called while the ${factory.scope}-scoped fixture "${factory.name}" of "${factory.node}" was being created. ` +
      "State belongs to one scenario, and the fixture outlives it: read the state in a step, and hand the fixture's value what it needs."
  );
}

/** State was reached where no scenario holds it. */
export function stateUnavailable(message: string): SuiteTreeError {
  return new SuiteTreeError("AM2510", message);
}

/**
 * A facet used a member of its context that the world it was read in does not have. The context's type says it is there,
 * since a facet is written apart from the hooks that read it, so using it says at once where it was read.
 */
export function facetMemberAbsent(facet: string, member: "attach" | "skip" | "scenario" | "feature" | "unique", scope: string): SuiteTreeError {
  const from =
    member === "feature"
      ? "a step, or a hook or fixture of a scenario or a feature"
      : member === "unique"
        ? "anywhere but a BeforeRun or AfterRun hook or a run-scoped fixture"
        : "a step, a Before or After hook or a scenario-scoped fixture";
  return new SuiteTreeError(
    "AM2510",
    `The facet "${facet}" used \`${member}\` outside a scenario, in a ${scope}-scoped hook or fixture, which has none. ` +
      `Call that check from ${from}.`
  );
}

// ---- fixtures (slice 3)

/** A fixture's name is a built-in of the world, or is taken (inherited, or declared in two layers), or an override has nothing to replace. */
export function fixtureName(node: string, name: string, problem: string): SuiteTreeError {
  return new SuiteTreeError("AM2511", `fixtures on "${node}": "${name}" ${problem}`);
}

/** An `override(factory, { scope })` that names a narrower scope than the fixture it replaces. */
export function overrideNarrows(node: string, name: string, inherited: string, named: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2512",
    `fixtures on "${node}": override of "${name}" names the ${named} scope, but "${name}" is ${inherited}-scoped where it is inherited. ` +
      "An override may widen a scope, never narrow it: every other fixture that reads it counts on its scope. Drop the scope to keep it, or declare a new fixture under another name."
  );
}

/** A fixture, or a hook, read a fixture of a narrower scope. `reader` says who, in words. */
export function scopeViolation(reader: string, readerScope: string, fixture: string, fixtureScope: string, owner: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2513",
    `${reader} is ${readerScope}-scoped, and it read the fixture "${fixture}", which is ${fixtureScope}-scoped (declared on "${owner}"). ` +
      (readerScope === "feature" && fixtureScope === "vu"
        ? `A feature-scoped fixture or hook is shared by every virtual user, so it cannot read one user's. ` +
          `Read "${fixture}" from a step, or make it worker-scoped if one value serves every user.`
        : `A ${readerScope}-scoped fixture or hook can read only fixtures of its own scope or a wider one. ` +
          `Make "${fixture}" ${readerScope}-scoped or wider, or read it from something ${fixtureScope}-scoped.`)
  );
}

/** A factory reads a name its own layer overrides: it would get the inherited value, and the override sits beside it (D-85). */
export function readsShadowedFixture(reader: string, fixture: string, node: string, layer: number): SuiteTreeError {
  return new SuiteTreeError(
    "AM2518",
    `${reader} reads the inherited fixture "${fixture}", but its own layer (layer ${layer + 1} of "${node}") overrides "${fixture}" ` +
      `beside it, so it would not see the override. Move ${reader} to a later layer: layers({ ${fixture}: override(...) }, { ... }).`
  );
}

/**
 * A step or hook ended while its fixtures were being prepared (its timeout came first), so its handler did not run. It
 * is a failure, not a quiet success: a process hook's outcome is kept for every later feature, which must not go on
 * as if the set-up had been done.
 */
export function endedBeforeReady(reader: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2520",
    `${reader} ended before the fixtures it names were ready, so its handler was not run. ` +
      "A fixture that takes longer to create than the step or hook may run needs a longer timeout, or a faster factory."
  );
}

/** A fixture is read from a layer that cannot see it. */
export function fixtureNotVisible(reader: string, fixture: string, why: string): SuiteTreeError {
  return new SuiteTreeError("AM2514", `${reader} read the fixture "${fixture}", ${why}`);
}

/** A factory threw, or returned a promise that rejected. The original error is the `cause`. */
export function fixtureFailed(name: string, scope: string, owner: string, cause: unknown): SuiteTreeError {
  const reason = cause instanceof Error ? cause.message : String(cause);
  const error = new SuiteTreeError("AM2515", `The ${scope}-scoped fixture "${name}" (declared on "${owner}") could not be created: ${reason}`);
  (error as { cause?: unknown }).cause = cause;
  return error;
}

/** A fixture is read after the scope that held it was torn down. */
export function scopeEnded(reader: string, fixture: string, scope: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2516",
    `${reader} read the fixture "${fixture}" after its ${scope} scope ended. Read it while the ${scope} is running, not from a callback that outlives it.`
  );
}

/** A cleanup was registered after the scope it belongs to ended, so nothing would ever run it. */
export function cleanupAfterEnd(label: string, scope: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2516",
    `cleanup.add("${label}", fn) was called after its ${scope} scope ended, so it can never run. ` +
      "Register cleanups while the fixture or step runs, not from a callback that outlives its scope."
  );
}

/** A fixture was still being created when its scope ended, and the scope stopped waiting for it. */
export function fixtureAbandoned(name: string, scope: string, waitedMs: number): SuiteTreeError {
  return new SuiteTreeError(
    "AM2515",
    `The ${scope}-scoped fixture "${name}" was still being created ${waitedMs} ms after its scope ended, so it was abandoned: ` +
      "the cleanups it registered so far were run, and the ones it registers later run if it ever finishes. Give its factory a timeout, or stop it when its `signal` aborts."
  );
}

/** A fixture whose factory is asynchronous was read where nothing could wait for it. */
export function fixtureNotReady(reader: string, name: string, fromTheRun = false): SuiteTreeError {
  // In a standalone worker a run fixture is built in the command's process, so every read of it has to wait for it.
  const what = fromTheRun
    ? `read the run fixture "${name}" before it was ready: with workers it is built in the command's process, and arrives asynchronously. `
    : `read the fixture "${name}", whose factory is asynchronous, before it was ready. `;
  return new SuiteTreeError(
    "AM2517",
    `${reader} ${what}` +
      "A step, a hook and a factory wait for the fixtures their own text names; a read made anywhere else " +
      "(a helper, a page object, a handler behind a wrapper) is not waited for. " +
      `Await it there: await ready("${name}"), on the world or on current().`
  );
}


// ---- env and requires (slice 4)

/** A node's `requires` is neither a requirement name nor a list of keys of the node's env. */
export function requiresInvalid(node: string, problem: string): SuiteTreeError {
  return new SuiteTreeError("AM2522", `requires on "${node}": ${problem}`);
}

/** A node's `requires` names a requirement set that the config does not define. */
export function requirementSetUnknown(node: string, name: string, known: readonly string[]): SuiteTreeError {
  const defined = known.length === 0 ? "The config defines none" : `The config defines ${known.map((set) => `"${set}"`).join(", ")}`;
  return new SuiteTreeError(
    "AM2523",
    `requires on "${node}" names the requirement set "${name}", which the config does not define under env.requirements. ${defined}. ` +
      `Define it there, or write a list of keys: requires: ["${name}"].`
  );
}

/** A `requires` is not met in a profile that fails instead of skipping. */
export function requirementUnmet(node: string, reason: string): SuiteTreeError {
  return new SuiteTreeError("AM2525", `"${node}" ${reason}. The profile says env.onMissing is "fail", so the scenario fails instead of being skipped.`);
}

// ---- step packs (slice 5)

/** Two different packs with one name are on a node's chain: a plan, a report and the pack's state name a pack by its name. */
export function packNameTaken(node: string, name: string, where: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2527",
    `use on "${node}": a step pack named "${name}" is already ${where}, and this one is another pack with the same name. ` +
      "A pack is known by its name in plans and reports, so two packs on one chain need two names. Rename one with defineStepPack(\"another-name\", ...)."
  );
}

/** A pack is attached to a node that cannot give it what it needs. The compiler says the same with more detail. */
export function packNeedsNotMet(node: string, pack: string, missing: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2528",
    `use on "${node}": the step pack "${pack}" ${missing}. ` +
      "Attach the pack to a node that provides what it needs, or declare that on this node or above it."
  );
}

/** Two response slots in one node chain (nodes or attached packs) share a phrase (D-90). */
export function responsePhraseTaken(phrase: string, where: string, existingOwner: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2529",
    `response("${phrase}") on ${where} shares a phrase with ${existingOwner}. ` +
      "Each response slot in a node chain must have a unique phrase so {response} steps identify one exchange. Pick another phrase."
  );
}

// ---- the root (AM2533)

/**
 * A second `defineSuite()` from another file, while the registry holds the root another file declared. One root per
 * project: a second project or profile loads in its own process, or after the host resets the registry. Both call
 * sites are named, as `file:line`.
 */
export function rootFromOtherFile(first: string, second: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2533",
    `defineSuite() at ${second} would replace the root declared at ${first}, which is still registered in this process. ` +
      "A project has one root. A second project or profile loads in its own process, or after the host resets the registry.",
    LOAD_ERROR_EXIT_CODE
  );
}

/** What a worker is on a host that does not say (`FeatureHost.worker`): Vitest and Jest keep one test file. */
const DEFAULT_WORKER = "one test file";

/** A `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches a feature on a host whose process is not the whole run (D-109). */
export function runNotWhole(
  host: string,
  feature: string,
  declared: readonly string[],
  worker = DEFAULT_WORKER
): SuiteTreeError {
  return new SuiteTreeError(
    "AM2534",
    `The feature "${feature}" runs on ${host}, where no process is the whole run, and it is reached by ${declared.length === 1 ? "a declaration" : `${declared.length} declarations`} of the run:\n` +
      declared.map((line) => `  - ${line}`).join("\n") +
      `\nA run is everything one command runs, and on ${host} no one process is sure to run all of it, so nothing here would happen once per run. ` +
      `Use the worker ({ scope: "worker" }, BeforeAll, AfterAll): it is what ${host} keeps, for ${worker}. ` +
      `For something that must happen once for every file (start a service, seed a database), use ${host}'s own global setup and hand what it made to the suite through env.`
  );
}

// ---- Playwright's fixtures (AM2538, AM2539)

/** `world.page` or `world.context` in a scenario whose node declares neither it nor what brings it (D-192). */
export function playwrightUndeclared(member: string, node: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2538",
    `world.${member} was read in a scenario of "${node}", which does not declare it. ` +
      "Playwright sets a scenario's fixtures up before it starts, so a node says which it needs: " +
      `add playwright: ["${member}"] to the definition of "${node}" (or of a node above it).`
  );
}

/** One of Playwright's fixtures, read on a host that has none. */
export function playwrightOnly(member: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2539",
    `world.${member} is one of Playwright's fixtures (page, context, request, browserName), which exist on Playwright only, ` +
      'and this scenario runs on another host. Run it with Playwright, or give its node a "requires" so other hosts skip it.'
  );
}

// ---- run data (AM2535)

/**
 * A `run`-scoped fixture's value holds something that is not data (D-155). `problem` is what `firstNonData` found, as `path is what`.
 * The value is copied to every worker, so it may hold only data; what is live is built in a `worker` fixture from it.
 */
export function runValueNotData(name: string, node: string, problem: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2535",
    `The run fixture "${name}" of "${node}" returned something that is not data:\n  ${problem}.\n` +
      "A run fixture's value is copied to every worker, so it can hold only data: strings, numbers, booleans, dates, bytes, arrays and plain objects. " +
      'Return what a worker needs to build the object (an address, a token, ids) and build the object in a { scope: "worker" } fixture from it. ' +
      "Keep what only the run's teardown needs in the factory and end it with cleanup.add(...).\n" +
      "See https://bendat.github.io/autometa/docs/reference/error-codes#am2535"
  );
}
