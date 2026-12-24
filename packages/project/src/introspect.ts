import { createHook } from "node:async_hooks";
import childProcess from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { DiagnosticError, isDiagnosticError, sharedState } from "@autometa/errors";

import {
  introspectionState,
  type IntrospectionGuardError,
  type IntrospectionState,
} from "./introspect-guard";
import { diagnosticText, thrownDiagnosticOf } from "./diagnostics";
import { originalPosition } from "./rewritten-maps";
import {
  AM1101,
  AM1102,
  AM1103,
  AM1104,
  AM1105,
  AM1108,
  AM1109,
  AM1110,
  INTROSPECTION_RULES,
  type DiagnosticSeverity,
  type ProjectDiagnostic,
} from "./pure/diagnostics";

/**
 * Introspection mode, layers 2 to 4 (project-model 5.2), and the collector that applies them.
 *
 * Loading a project imports its event, support and step files so their registrations can be read.
 * The contract (5.1) is that importing does nothing else. This file watches for the four things an
 * import must not do, and names the file:
 *
 * - **Detectors** replace `child_process`'s spawn functions, `net.Socket.prototype.connect`,
 *   `net.Server.prototype.listen` and the `fs` write functions for the length of a load. A blocked call
 *   throws instead of acting, so no service is touched.
 * - **The env proxy** replaces `process.env`. A read from a stack frame inside the project is recorded;
 *   a read from a dependency (`debug` reads env when it is imported) is not.
 * - **The idle check** tracks the timers, sockets and servers an import creates, records any that is still
 *   running, and then closes them, so the loading process can exit and a second copy of the module (the
 *   runner's) is not shadowed by a live one.
 * - **The event bus** is swapped for an empty one for the length of a load, so a listener an events file
 *   registers at import time is dropped with it and does not run twice when the runner imports the file.
 *
 * Every patch is switched off when the load ends, not only removed: a function a dependency captured
 * while the patch was in place (`const { execFileSync } = require("node:child_process")`) delegates to
 * the original from then on.
 *
 * This is detection, not a sandbox: it catches the mistakes people make, not deliberate evasion, and
 * it does not see a function captured before the patch, a native addon or a worker thread.
 */

/** How a detector finding counts: an error stops the command, a warning is printed (Q-53, D-46). */
export type DetectorStrictness = "error" | "warn";

export interface IntrospectOptions {
  /** The project root. A stack frame under it, outside `node_modules`, is a project file. */
  readonly root: string;
  /**
   * What a detector finding is. The guard's own AM1108 is an error either way. Under `"warn"` the
   * calls that act on the world (connect, listen, spawn, write) are still blocked, so no service is
   * touched, and an env read is recorded and allowed through: it has no side effect to prevent, and
   * failing the import over it would hide the file's steps. Under `"error"` an env read throws too.
   */
  readonly detectors: DetectorStrictness;
  /** The OS temp folder, which a load may always write to. Defaults to `os.tmpdir()`. */
  readonly temp?: string;
  /** Folders a load may write to besides the OS temp folder and any `node_modules/.cache`: the CLI's cache folder. */
  readonly writable?: readonly string[];
  /** Turns an absolute file into the form a diagnostic shows (relative to the root). Defaults to the path itself. The result is made POSIX (forward slashes) whatever this returns. */
  readonly display?: (file: string) => string;
}

export interface IntrospectedImport {
  /** The exports of every file that imported, in order. A file that failed has no entry. */
  readonly imported: readonly unknown[];
  /** Absolute paths of the files that threw or were stopped. Their definitions are unknown. */
  readonly incomplete: readonly string[];
  /** Every finding, in file order. AM1108 and AM1109 are errors; the rest follow `detectors`. */
  readonly diagnostics: readonly ProjectDiagnostic[];
}

type Operation = "connect" | "listen" | "spawn" | "write" | "env";

const CODE_OF: Readonly<Record<Operation, string>> = {
  connect: AM1101,
  listen: AM1101,
  spawn: AM1103,
  write: AM1104,
  env: AM1102,
};

/** An error a detector throws in place of the call it blocked. It carries the code; match on that. */
class DetectorError extends DiagnosticError {
  constructor(code: string, detail: string) {
    super(code, detail);
    this.name = "IntrospectionDetectorError";
  }
}

interface Finding {
  readonly code: string;
  readonly severity: DiagnosticSeverity;
  readonly file: string;
  readonly line?: number;
  readonly detail?: string;
  /** A diagnostic the file threw while it loaded, reported under its own code: `detail` is its text, which is the finding's message. */
  readonly loading?: true;
}

/** Findings that mean a call was stopped, so the file's definitions are partial or unknown. */
const STOPPING_CODES: ReadonlySet<string> = new Set([AM1101, AM1103, AM1104, AM1108]);

/** Where `@autometa/events` keeps its bus. Read here by name, so this package needs no dependency on it. */
const eventBus = sharedState<{ readonly dispatcher?: { clear?: () => void } }>("@autometa/events/bus", 1, "@autometa/project");

const CHILD_PROCESS_FUNCTIONS = ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"] as const;

const FS_WRITE_FUNCTIONS = [
  "writeFile",
  "writeFileSync",
  "appendFile",
  "appendFileSync",
  "createWriteStream",
  "mkdir",
  "mkdirSync",
  "rm",
  "rmSync",
  "rmdir",
  "rmdirSync",
  "unlink",
  "unlinkSync",
  "rename",
  "renameSync",
  "copyFile",
  "copyFileSync",
  "truncate",
  "truncateSync",
] as const;

/** `fs.promises` has the same names without a `Sync` form or a stream. */
const FS_PROMISE_WRITE_FUNCTIONS = ["writeFile", "appendFile", "mkdir", "rm", "rmdir", "unlink", "rename", "copyFile", "truncate"] as const;

/** Functions that remove or change their first path argument as well as writing the second: a rename. */
const RENAME_FUNCTIONS: ReadonlySet<string> = new Set(["rename", "renameSync"]);

/** Functions that only read their first path argument and write the second: a copy. */
const COPY_FUNCTIONS: ReadonlySet<string> = new Set(["copyFile", "copyFileSync"]);

const posix = (path: string): string => path.split("\\").join("/");

const trimTrailingSlashes = (path: string): string => {
  let end = path.length;
  while (end > 0 && path[end - 1] === "/") {
    end -= 1;
  }
  return path.slice(0, end);
};

/** The file and line a stack frame names, when it names one. Works on V8 frames, with or without a function name. */
const frameLocation = (
  frame: string
): { readonly file: string; readonly line?: number; readonly column?: number } | undefined => {
  let text = frame.trim();
  if (!text.startsWith("at ")) {
    return undefined;
  }
  text = text.slice(3);
  if (text.endsWith(")")) {
    const open = text.lastIndexOf("(");
    text = open === -1 ? text.slice(0, -1) : text.slice(open + 1, -1);
  }
  // The location ends in :line:column; a drive letter or a URL scheme has a colon too, so strip two numbers only.
  let line: number | undefined;
  let column: number | undefined;
  for (let part = 0; part < 2; part += 1) {
    const colon = text.lastIndexOf(":");
    const tail = colon === -1 ? "" : text.slice(colon + 1);
    if (tail.length === 0 || !/^\d+$/u.test(tail)) {
      break;
    }
    if (part === 1) {
      line = Number(tail);
    } else {
      column = Number(tail);
    }
    text = text.slice(0, colon);
  }
  // The loop strips the column first and the line second.
  if (text.startsWith("file://")) {
    try {
      text = fileURLToPath(text);
    } catch {
      return undefined;
    }
  }
  if (!isAbsolute(text)) {
    return undefined;
  }
  return line !== undefined ? { file: text, line, ...(column !== undefined ? { column } : {}) } : { file: text };
};

const isProjectFile = (file: string, root: string): boolean => {
  const normal = posix(file);
  const base = trimTrailingSlashes(posix(root));
  return normal.startsWith(`${base}/`) && !normal.includes("/node_modules/");
};

/**
 * Where in the project the current call came from: the first stack frame inside it. With
 * `innermost`, only the first frame that names a file counts, and it must be a project file: a
 * dependency that reads env while it is imported is then not blamed, though the project file that
 * required it is further down the stack.
 */
const projectFrame = (
  root: string,
  innermost = false,
  stack: string = new Error().stack ?? ""
): { readonly file: string; readonly line?: number } | undefined => {
  for (const frame of stack.split("\n")) {
    const location = frameLocation(frame);
    if (!location) {
      continue;
    }
    if (isProjectFile(location.file, root)) {
      // A file the loader rewrote runs under its own path with a position in the rewritten code: report the line as written.
      const written = location.line === undefined ? undefined : originalPosition(location.file, location.line, location.column);
      return written ? { file: location.file, line: written.line } : { file: location.file, ...(location.line !== undefined ? { line: location.line } : {}) };
    }
    if (innermost) {
      return undefined;
    }
  }
  return undefined;
};

/**
 * `host:port` or a socket path, from the arguments of `connect` or `listen`. Node's own callers pass
 * them already normalised, as `[options, callback]`.
 */
const describeEndpoint = (args: readonly unknown[]): string => {
  let first = args[0];
  if (Array.isArray(first)) {
    first = first[0];
  }
  if (typeof first === "object" && first !== null) {
    const { host, port, path } = first as { host?: unknown; port?: unknown; path?: unknown };
    return typeof path === "string" ? path : `${typeof host === "string" ? host : "localhost"}:${String(port ?? "")}`;
  }
  if (typeof first === "number") {
    return `${typeof args[1] === "string" ? args[1] : "localhost"}:${first}`;
  }
  return String(first ?? "");
};

const pathOf = (value: unknown): string | undefined => {
  if (typeof value === "string") {
    return value;
  }
  if (Buffer.isBuffer(value)) {
    return value.toString();
  }
  if (value instanceof URL && value.protocol === "file:") {
    return fileURLToPath(value);
  }
  return undefined;
};

/** One introspection load at a time: the patches are global (5.2). Later loads wait for the earlier one. */
let queue: Promise<unknown> = Promise.resolve();

/** What a patched function does while a load is running: stop the call and record it. */
interface Session {
  readonly block: (operation: Operation, detail: string | undefined) => never;
  readonly write: (name: string, args: unknown[]) => void;
  readonly env: (key: string, stack: string) => void;
}

/**
 * The load in progress, or `undefined` between loads. A dependency can capture a patched function while
 * it is imported and keep it for the life of the process (a CommonJS `require` of `node:child_process`
 * that destructures it, say), and the project loader keeps `node_modules` modules across loads. So a
 * wrapper does not carry its own load's state: it asks for the current session each time it is called,
 * does what the original does when there is none, and is guarded again by the next load.
 */
let session: Session | undefined;

/**
 * Imports `files` one at a time with the detectors on, and reports what they found. A file that
 * throws, or that a detector stopped, is recorded and the load goes on with the next file, so one pass
 * names every problem (5.3). The Node built-ins are restored before this returns, whatever happened.
 *
 * @param importFile how one file is imported; it may return a promise. The CLI and `loadProject` pass their loader.
 */
export const importIntrospected = (
  files: readonly string[],
  importFile: (file: string) => unknown,
  options: IntrospectOptions
): Promise<IntrospectedImport> => {
  const run = queue.then(() => load(files, importFile, options));
  queue = run.catch(() => undefined);
  return run;
};

const load = async (
  files: readonly string[],
  importFile: (file: string) => unknown,
  options: IntrospectOptions
): Promise<IntrospectedImport> => {
  const { root } = options;
  const display = options.display ?? ((file: string): string => file);
  const writable = [options.temp ?? tmpdir(), ...(options.writable ?? [])].map((folder) => trimTrailingSlashes(posix(resolve(folder))));

  let current = "";
  let findings: Finding[] = [];
  const seen = new Set<string>();
  const record = (operation: Operation, detail: string | undefined, frame = projectFrame(root)): void => {
    const code = CODE_OF[operation];
    const file = frame?.file ?? current;
    const key = `${code}|${file}|${frame?.line ?? ""}|${detail ?? ""}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    findings.push({
      code,
      severity: options.detectors === "error" ? "error" : "warning",
      file,
      ...(frame?.line !== undefined ? { line: frame.line } : {}),
      ...(detail !== undefined ? { detail } : {}),
    });
  };
  const block = (operation: Operation, detail: string | undefined): never => {
    record(operation, detail);
    throw new DetectorError(CODE_OF[operation], `${INTROSPECTION_RULES[CODE_OF[operation]]?.summary ?? "A blocked call"}${detail ? `: ${detail}` : ""}`);
  };

  // --- layer 1: the guard's own calls land here
  const state: IntrospectionState = {
    onGuard: (operation: string, _hint: string | undefined, _error: IntrospectionGuardError): void => {
      const frame = projectFrame(root);
      const file = frame?.file ?? current;
      const key = `${AM1108}|${file}|${frame?.line ?? ""}|${operation}`;
      if (!seen.has(key)) {
        seen.add(key);
        findings.push({ code: AM1108, severity: "error", file, ...(frame?.line !== undefined ? { line: frame.line } : {}), detail: operation });
      }
    },
  };

  // --- layer 2: detectors
  // Restoring a built-in does not reach a copy a dependency captured, so every wrapper asks for the
  // current `session` (see above): between loads it does what the original does, and during the next
  // one it is guarded again.
  const restore: Array<() => void> = [];
  let undoFailed = false;
  let undoError: unknown;
  const replace = <T extends object>(target: T, name: string, make: (original: (...args: unknown[]) => unknown) => (...args: unknown[]) => unknown): void => {
    const holder = target as unknown as Record<string, unknown>;
    const original = holder[name];
    if (typeof original !== "function") {
      return;
    }
    holder[name] = make(original as (...args: unknown[]) => unknown);
    restore.push(() => {
      holder[name] = original;
    });
  };

  for (const name of CHILD_PROCESS_FUNCTIONS) {
    replace(childProcess, name, (original) => function guarded(this: unknown, ...args: unknown[]) {
      return session ? session.block("spawn", String(args[0] ?? name)) : original.apply(this, args);
    });
  }
  replace(net.Socket.prototype, "connect", (original) =>
    function connect(this: unknown, ...args: unknown[]): unknown {
      return session ? session.block("connect", describeEndpoint(args)) : original.apply(this, args);
    }
  );
  replace(net.Server.prototype, "listen", (original) =>
    function listen(this: unknown, ...args: unknown[]): unknown {
      return session ? session.block("listen", describeEndpoint(args)) : original.apply(this, args);
    }
  );

  const isWritable = (path: string): boolean => {
    const normal = posix(resolve(path));
    return normal.includes("/node_modules/.cache/") || writable.some((folder) => normal === folder || normal.startsWith(`${folder}/`));
  };
  const writeGuard = (name: string, args: unknown[]): void => {
    // A rename changes both paths. A copy only creates its destination: the source is read, so a module
    // may copy a project fixture into the temp or cache folder.
    const targets = RENAME_FUNCTIONS.has(name) ? [args[0], args[1]] : COPY_FUNCTIONS.has(name) ? [args[1]] : [args[0]];
    for (const value of targets) {
      const path = pathOf(value);
      if (path !== undefined && !isWritable(path)) {
        block("write", path);
      }
    }
  };
  for (const name of FS_WRITE_FUNCTIONS) {
    replace(fs, name, (original) => function guarded(this: unknown, ...args: unknown[]) {
      session?.write(name, args);
      return original.apply(this, args);
    });
  }
  for (const name of FS_PROMISE_WRITE_FUNCTIONS) {
    replace(fs.promises, name, (original) => function guarded(this: unknown, ...args: unknown[]) {
      session?.write(name, args);
      return original.apply(this, args);
    });
  }
  syncBuiltinESMExports();

  // --- layer 3: the env proxy
  const realEnv = process.env;
  const stackLimit = Error.stackTraceLimit;
  const readEnv = (key: string, stack: string): void => {
    const frame = projectFrame(root, true, stack);
    if (frame !== undefined) {
      record("env", key, frame);
      if (options.detectors === "error") {
        throw new DetectorError(AM1102, `${INTROSPECTION_RULES[AM1102]?.summary ?? ""}: ${key}`);
      }
    }
  };
  process.env = new Proxy(realEnv, {
    get(target, key) {
      if (typeof key !== "string" || !session) {
        return target[key as unknown as string];
      }
      // The first two lines are "Error" and this trap; the next frame is whoever read the variable.
      session.env(key, (new Error().stack ?? "").split("\n").slice(2).join("\n"));
      return target[key as string];
    },
    set(target, key, value: unknown) {
      target[key as string] = value as string;
      return true;
    },
    deleteProperty(target, key) {
      delete target[key as string];
      return true;
    },
  });
  restore.push(() => {
    process.env = realEnv;
  });
  Error.stackTraceLimit = Math.max(stackLimit, 30);
  restore.push(() => {
    Error.stackTraceLimit = stackLimit;
  });

  let tracker: ResourceTracker | undefined;
  const trackers: ResourceTracker[] = [];
  const imported: unknown[] = [];
  const incomplete: string[] = [];
  const diagnostics: ProjectDiagnostic[] = [];
  const toIntrospectionDiagnostic = (finding: Finding): ProjectDiagnostic => ({
    code: finding.code as ProjectDiagnostic["code"],
    severity: finding.severity,
    message: `${INTROSPECTION_RULES[finding.code]?.summary ?? "A project file broke the loading contract"}${finding.detail && finding.code !== AM1109 ? ` (${finding.detail.split("\n")[0]})` : ""}. ${INTROSPECTION_RULES[finding.code]?.fix ?? ""}`.trim(),
    file: posix(display(finding.file)),
    ...(finding.line !== undefined ? { line: finding.line } : {}),
    ...(finding.detail !== undefined ? { detail: finding.detail } : {}),
  });
  const toDiagnostic = (finding: Finding): ProjectDiagnostic =>
    finding.loading === true
      ? {
          code: finding.code as ProjectDiagnostic["code"],
          severity: finding.severity,
          // The diagnostic's own text is the message, as any coded diagnostic reads; there is no stack to add.
          message: finding.detail ?? "",
          file: posix(display(finding.file)),
          ...(finding.line !== undefined ? { line: finding.line } : {}),
          loading: true,
        }
      : toIntrospectionDiagnostic(finding);

  const mine: Session = { block, write: writeGuard, env: readEnv };
  session = mine;
  restore.push(() => {
    if (session === mine) {
      session = undefined;
    }
  });
  try {
    // The flag that tells the guard (and `@autometa/http`, which reads it by name) that a project is loading. It is set
    // inside the `try`, so a refusal (AM1021, when another version of this package keeps it) still restores the rest.
    introspectionState.set(state);
    restore.push(() => {
      introspectionState.clear();
    });

    // --- the event bus: `@autometa/events` keeps one as shared state. An events file that registers a
    // listener at its top level would otherwise leave it there, and the runner's own import of the file
    // would add a second. Hide the real bus for the load (the package makes a fresh one on first use),
    // empty whatever the files registered on it, and put the real one back.
    const realBus = eventBus.read();
    eventBus.clear();
    restore.push(() => {
      eventBus.read()?.dispatcher?.clear?.();
      if (realBus === undefined) {
        eventBus.clear();
      } else {
        eventBus.set(realBus);
      }
    });
    for (const file of files) {
      current = file;
      findings = [];
      tracker = trackResources(root);
      let failure: unknown;
      let loaded = false;
      let exports: unknown;
      // Whatever an async call the file made rejects with, unobserved, while it loads or in the tick after
      // is the file's: `void http.poll()` has no `await` to carry the error into the import. Node would
      // end the process on it, so this loader takes the event for the length of the import and gives the
      // other listeners (a test runner's, say) back afterwards.
      const leakedRejections: unknown[] = [];
      const onRejection = (reason: unknown): void => {
        leakedRejections.push(reason);
      };
      const previous = process.listeners("unhandledRejection");
      process.removeAllListeners("unhandledRejection");
      process.on("unhandledRejection", onRejection);
      try {
        try {
          exports = await importFile(file);
          loaded = true;
        } catch (error) {
          failure = error;
        }

        // --- layer 4: what the import left running. Timer and socket handles settle across a tick, and
        // so does an unhandled rejection: Node reports it after the microtasks that follow the import.
        await new Promise<void>((done) => setImmediate(done));
      } finally {
        process.removeListener("unhandledRejection", onRejection);
        for (const listener of previous) {
          process.on("unhandledRejection", listener);
        }
      }
      for (const reason of leakedRejections) {
        const code = (reason as { code?: unknown } | null)?.code;
        const known = typeof code === "string" && INTROSPECTION_RULES[code] !== undefined;
        // A guard or detector refusal already recorded its finding; add it only when it somehow did not.
        if (known && findings.some((finding) => finding.code === code)) {
          continue;
        }
        const thrown = known ? undefined : thrownDiagnosticOf(reason);
        if (thrown !== undefined) {
          findings.push(loadingFinding(thrown, file, root));
          continue;
        }
        const stack = reason instanceof Error ? reason.stack ?? reason.message : String(reason);
        findings.push({
          code: known ? code : AM1109,
          severity: known && code !== AM1109 && code !== AM1108 ? (options.detectors === "error" ? "error" : "warning") : "error",
          file,
          detail: known ? (reason instanceof Error ? (isDiagnosticError(reason) && typeof reason.detail === "string" ? reason.detail : reason.message) : String(reason)) : `${readableStack(stack, root)}${resolutionHint(stack)}`,
        });
      }
      const leaked = tracker.leaked();
      // Report it now, close it when the whole load has settled: a later file may be awaiting a timer
      // this one started (a support file's `ready` promise), and clearing it would strand that import.
      tracker.stop();
      trackers.push(tracker);
      if (leaked.length > 0) {
        findings.push({
          code: AM1105,
          severity: options.detectors === "error" ? "error" : "warning",
          file,
          detail: leaked.join(", "),
        });
      }

      // The error a detector or the guard threw is already a finding. A diagnostic the file threw (or one its error wraps)
      // is a finding of its own, under its own code. Any other failure is the file's own, even after a blocked call
      // (a module that catches an optional spawn and then throws about its configuration): AM1109, or AM1110 when the
      // loader, and not the project, is the cause.
      const thrown = failure !== undefined && !isIntrospectionError(failure) ? thrownDiagnosticOf(failure) : undefined;
      if (thrown !== undefined) {
        findings.push(loadingFinding(thrown, file, root));
      } else if (failure !== undefined && !isIntrospectionError(failure)) {
        const stack = failure instanceof Error ? failure.stack ?? failure.message : String(failure);
        const limit = loaderLimit(failure, root);
        findings.push({
          code: limit !== undefined ? AM1110 : AM1109,
          severity: limit !== undefined ? "warning" : "error",
          file,
          detail: limit !== undefined ? posix(limit) : `${readableStack(stack, root)}${resolutionHint(stack)}`,
        });
      }
      // Its definitions are unknown when it threw or when a call it made was stopped.
      const stopped = findings.some((finding) => STOPPING_CODES.has(finding.code));
      if (loaded && !stopped) {
        imported.push(exports);
      } else {
        incomplete.push(file);
      }
      diagnostics.push(...findings.map(toDiagnostic));
    }
  } finally {
    // A timer left running would keep the CLI alive after the run, and it belongs to this copy of the
    // module, which the runner's import cannot reach to clear. This runs once, whatever the load did.
    for (const done of new Set(tracker ? [...trackers, tracker] : trackers)) {
      done.dispose();
      done.stop();
    }
    // Every restore runs, even after one throws (AM1021, when the project made a shared state at
    // another version): the first error is raised below, once the rest of the process is put back.
    for (const undo of restore.reverse()) {
      try {
        undo();
      } catch (error) {
        if (!undoFailed) {
          undoFailed = true;
          undoError = error;
        }
      }
    }
    syncBuiltinESMExports();
  }
  if (undoFailed) {
    throw undoError;
  }
  return { imported, incomplete, diagnostics };
};

/**
 * An error's stack as a person needs it: the message, then the frames in the project's own files (at
 * most three), with the project root left off so the paths read the same on every machine. The loader's
 * and the dependencies' frames are noise here. When no frame is in the project, the first two stay.
 */
/** What a failure to resolve or require a module looks like, in any Node version. */
const RESOLUTION_FAILURES = ["Cannot find module", "ERR_MODULE_NOT_FOUND", "ERR_REQUIRE_ESM", "require() of ES Module", "ERR_UNKNOWN_FILE_EXTENSION"];

/**
 * A step file that imports through something only a runner sets up (a Vite alias, a `tsconfig` path the
 * runner maps, `vitest`'s own module graph) cannot be imported here, where jiti loads it. Say so, since
 * the same file may work under the runner, and name what to do.
 */
const resolutionHint = (stack: string): string =>
  RESOLUTION_FAILURES.some((marker) => stack.includes(marker))
    ? "\nAutometa imports step files itself (with jiti), not through your runner, so a Vite alias, a runner's module mapping or a path only the runner resolves does not apply here. " +
      "Import that module by a relative path or a package name Node resolves, or keep it out of the step files' top level."
    : "";

const readableStack = (stack: string, root: string): string => {
  const lines = stack.split("\n");
  const firstFrame = lines.findIndex((line) => line.trim().startsWith("at "));
  const head = firstFrame === -1 ? lines : lines.slice(0, firstFrame);
  const frames = firstFrame === -1 ? [] : lines.slice(firstFrame);
  const own = frames.filter((frame) => {
    const location = frameLocation(frame);
    return location !== undefined && isProjectFile(location.file, root);
  });
  const prefix = `${trimTrailingSlashes(posix(root))}/`;
  return [...head, ...(own.length > 0 ? own : frames).slice(0, own.length > 0 ? 3 : 2)]
    .map((line) => posix(line).split(prefix).join(""))
    .join("\n");
};

/** Whether `error`, or an error it was wrapped around (`cause`), is one a detector or the guard threw. */
const isIntrospectionError = (error: unknown, depth = 0): boolean => {
  if (!(error instanceof Error) || depth > 5) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return code === AM1108 || (typeof code === "string" && code.startsWith("AM11")) || isIntrospectionError((error as { cause?: unknown }).cause, depth + 1);
};

/** The line of an error's own `location`, when it names `file`. */
const namedLine = (error: DiagnosticError, file: string, root: string): number | undefined => {
  const { location } = error as { readonly location?: unknown };
  const written = typeof location === "string" ? /^(.*):(\d+)$/u.exec(location) : null;
  return written !== null && posix(resolve(root, written[1] as string)) === posix(file) ? Number(written[2]) : undefined;
};

/**
 * The finding for a diagnostic a file threw while it loaded: its own code, its text, and the line of the first frame of
 * its stack that is in the project, when that frame is in the file that was loading (a frame in a file it imported would
 * put another file's line next to this file's name). An error that says where the mistake is written (`location`, as
 * `file:line`, such as an `@autometa/http` mapping entry) is believed over its stack, which only reaches the call around it.
 */
const loadingFinding = (error: DiagnosticError, file: string, root: string): Finding => {
  const frame = projectFrame(root, false, error.stack ?? "");
  const line = namedLine(error, file, root) ?? (frame !== undefined && posix(frame.file) === posix(file) ? frame.line : undefined);
  return {
    code: error.code,
    severity: "error",
    file,
    ...(line !== undefined ? { line } : {}),
    detail: diagnosticText(error),
    loading: true,
  };
};

/** Error codes Node gives an import that the loader could not resolve or load. */
const LOADER_CODES: ReadonlySet<string> = new Set([
  "MODULE_NOT_FOUND",
  "ERR_MODULE_NOT_FOUND",
  "ERR_REQUIRE_ESM",
  "ERR_REQUIRE_ASYNC_MODULE",
  "ERR_PACKAGE_PATH_NOT_EXPORTED",
  "ERR_UNSUPPORTED_DIR_IMPORT",
  "ERR_UNKNOWN_FILE_EXTENSION",
]);

/** Globals a test runner defines for the files it loads, and the preflight's loader does not. */
const RUNNER_GLOBALS: ReadonlySet<string> = new Set(["jest", "vi", "expect", "describe", "it", "test", "beforeAll", "afterAll", "beforeEach", "afterEach"]);

/** The first quoted name in a message: `Cannot find module '@/world'` gives `@/world`. */
const quotedName = (message: string): string | undefined => {
  for (const quote of ["'", '"', "`"]) {
    const start = message.indexOf(quote);
    const end = start === -1 ? -1 : message.indexOf(quote, start + 1);
    if (end > start + 1) {
      return message.slice(start + 1, end);
    }
  }
  return undefined;
};

const isRelativeSpecifier = (name: string): boolean =>
  name.startsWith("./") || name.startsWith("../") || name.startsWith(".\\") || name.startsWith("..\\") || isAbsolute(name);

/**
 * When a file failed because Autometa's loader (jiti, or the CLI's own) cannot do what the project's
 * runner does, a sentence that says so; else `undefined`, and the failure is the project's (AM1109).
 *
 * The loader knows nothing of the runner's configuration, so it cannot resolve a Vite or Vitest `alias`,
 * a tsconfig `paths` entry or a Jest `moduleNameMapper`; it loads a package's CommonJS entry where the
 * runner loads the ES module one (`vitest` itself refuses to be required); and it defines none of the
 * runner's globals (`jest`, `vi`). The runner would load these files, so stopping the run on them
 * would reject a project that works. A relative import that does not exist is a typo, not a limit, and
 * stays an error, as does anything that is not about resolving or loading a module.
 */
const loaderLimit = (error: unknown, root?: string): string | undefined => {
  if (!(error instanceof Error)) {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  const message = error.message;
  if (error.name === "TypeError" && root !== undefined && readsHoistedImport(message, error.stack ?? "", root)) {
    return `${message} The file is part of an import cycle, and Autometa's loader runs every import of a file before the file's own code, where the runner (ts-jest) runs them in the order written, so the binding was not set yet. Autometa could not check this file; the runner loads it.`;
  }
  if (error.name === "ReferenceError") {
    const global = message.split(" ")[0] ?? "";
    return message === `${global} is not defined` && RUNNER_GLOBALS.has(global)
      ? `${global} is a global that the test runner defines. Autometa's loader does not, so it could not check this file; the runner loads it.`
      : undefined;
  }
  if (message.includes("cannot be imported in a CommonJS module using require")) {
    return `${message.split("\n")[0]} Autometa's loader requires the package where the runner imports it, so it could not check this file; the runner loads it.`;
  }
  const notFound = code === "MODULE_NOT_FOUND" || code === "ERR_MODULE_NOT_FOUND" || /^Cannot find (module|package) /u.test(message);
  if (notFound) {
    const name = quotedName(message);
    if (name === undefined || isRelativeSpecifier(name)) {
      return undefined;
    }
    return `Could not resolve '${name}'. A Vite or Vitest alias, a tsconfig path or a Jest moduleNameMapper entry may map it; Autometa's loader reads none of them, so it could not check this file. The runner loads it, and reports the error itself if it cannot.`;
  }
  if (typeof code === "string" && LOADER_CODES.has(code)) {
    return `${message.split("\n")[0]} The runner's loader may handle this where Autometa's does not, so it could not check this file; the runner loads it.`;
  }
  return undefined;
};

/**
 * True when a TypeError is most likely the loader's import hoisting and not the project's mistake: the
 * message is the form jiti's transform gives a call through a named import, `(0 , _mod.name) is not a
 * function`, and another project file (under `root`, not in `node_modules`) is still loading further
 * down the stack, that is, the call went round an import cycle. jiti runs a file's imports before its own
 * code and ts-jest runs them where they are written, so a binding the runner has set is `undefined` here.
 *
 * The rule is deliberately simple. It also accepts a missing export reached through a cycle (the runner
 * then fails on it itself), and it does not follow re-exports or check the order of the imports.
 */
const readsHoistedImport = (message: string, stack: string, root: string): boolean => {
  const suffix = ") is not a function";
  const text = message.trim();
  if (!text.startsWith("(0") || !text.endsWith(suffix)) {
    return false;
  }
  // `(0 , _mod.name)` or `(0, _mod.name)`: after the `0` and the comma, one dotted name and nothing else.
  const callee = text.slice(2, text.length - suffix.length).split(",").join(" ").trim();
  if (!callee.includes(".") || callee.includes(" ") || callee.includes("(")) {
    return false;
  }
  const frames = stack.split("\n").filter((line) => line.trimStart().startsWith("at "));
  if (frames.length < 2) {
    return false;
  }
  const failing = framePath(frames[0] as string);
  // Stack paths are real paths (`framePath`), so the root must be too, or a symlinked project never matches.
  const base = realRoot(root).split("\\").join("/");
  return frames.slice(1).some((frame, index) => {
    // The module's own code is an unnamed frame that jiti's `evalModule` called; a function has a name and ends in `)`.
    if (frame.trim().endsWith(")") || !(frames[index + 2] ?? "").trim().startsWith("at evalModule")) {
      return false;
    }
    const path = framePath(frame).split("\\").join("/");
    return path !== failing.split("\\").join("/") && path.startsWith(`${base}/`) && !path.includes("/node_modules/");
  });
};

/** `root` resolved through symlinks (a project opened through a linked folder, or macOS's `/tmp`). */
const realRoot = (root: string): string => {
  try {
    return fs.realpathSync(resolve(root));
  } catch {
    return resolve(root);
  }
};

/** The file a stack frame points at, with its `:line:column` removed, as a real path. */
const framePath = (frame: string): string => {
  let text = frame.trim().slice("at ".length);
  // `fn (/path:1:2)`: the wrapper opens at the first " (", so a folder such as `project (copy)` stays in the path.
  const open = text.indexOf(" (");
  if (open !== -1 && text.endsWith(")")) {
    text = text.slice(open + 2, -1);
  }
  for (let cut = 0; cut < 2; cut++) {
    const colon = text.lastIndexOf(":");
    if (colon > 1) {
      text = text.slice(0, colon);
    }
  }
  try {
    return fs.realpathSync(text);
  } catch {
    return text;
  }
};

/** The async resource types that keep the event loop alive, with the name `getActiveResourcesInfo` gives them. */
const HANDLE_TYPES: Readonly<Record<string, string>> = {
  Timeout: "Timeout",
  TCPWRAP: "TCPSocketWrap",
  TCPSERVERWRAP: "TCPServerWrap",
  PIPEWRAP: "PipeWrap",
  UDPWRAP: "UDPWrap",
  FSEVENTWRAP: "FSEventWrap",
};

interface ResourceTracker {
  /** The types of the resources this import created and left keeping the process alive. */
  leaked(): string[];
  /**
   * Closes what `leaked` reports that the project itself created: clears its timers and closes its
   * handles. One a dependency created is reported but left running. Safe to call more than once.
   */
  dispose(): void;
  /**
   * Stops watching for new resources. What was already seen stays, for `dispose` to close later: a later
   * file may be waiting on a timer an earlier one started. Safe to call more than once.
   */
  stop(): void;
}

/** What `getActiveResourcesInfo` reports as keeping the loop alive (Node 17.3 and later; none before). */
const activeResources = (): string[] =>
  (process as unknown as { getActiveResourcesInfo?: () => string[] }).getActiveResourcesInfo?.() ?? [];

/** The resource types present after an import that were not before it, as a multiset difference. */
const leakedResources = (before: readonly string[], after: readonly string[]): string[] => {
  const remaining = new Map<string, number>();
  for (const type of before) {
    remaining.set(type, (remaining.get(type) ?? 0) + 1);
  }
  const leaked: string[] = [];
  for (const type of after) {
    const count = remaining.get(type) ?? 0;
    if (count > 0) {
      remaining.set(type, count - 1);
    } else if (!leaked.includes(type)) {
      leaked.push(type);
    }
  }
  return leaked;
};

/**
 * Tracks the timers and handles an import creates, for as long as it runs. An async hook records each
 * one made from project code (the project is in the creating stack) and its destroy removes it, so a
 * timer the host process clears meanwhile cannot hide a leak, and a timer the host starts is not blamed.
 * What is left is reported when it still keeps the loop alive: an unref'd timer does not. Where async
 * hooks cannot be used, the count of active resources before and after stands in.
 */
const trackResources = (root: string): ResourceTracker => {
  const before = activeResources();
  const created = new Map<number, { readonly type: string; readonly resource: object; readonly owned: boolean }>();
  let stopped = false;
  let hook: ReturnType<typeof createHook> | undefined;
  try {
    hook = createHook({
      init(asyncId, type, _trigger, resource) {
        const name = HANDLE_TYPES[type];
        if (name === undefined || stopped) {
          return;
        }
        // A project file somewhere in the stack makes it part of this load's findings. It is the project's
        // to close only when the innermost file creating it is a project file: a dependency's timer
        // (`ready = new Promise(r => setTimeout(r, 100))`) belongs to a module that stays cached across
        // loads, which cannot start it again, so clearing it would strand the next load that awaits it.
        // The first two lines are "Error" and this hook.
        const stack = (new Error().stack ?? "").split("\n").slice(2).join("\n");
        if (projectFrame(root, false, stack) !== undefined) {
          created.set(asyncId, { type: name, resource, owned: projectFrame(root, true, stack) !== undefined });
        }
      },
      destroy(asyncId) {
        created.delete(asyncId);
      },
    });
    hook.enable();
  } catch {
    hook = undefined;
  }
  /**
   * The process's own stdin, stdout and stderr are the host's, whoever made them: Node creates a piped
   * stdout lazily, under the stack of the first `console.log`, so a project file that logs while it is
   * imported would otherwise have its stdout reported as a leak and closed. A stream handle reports the
   * descriptor it wraps (`fd`), which is read without touching `process.stdin`, whose getter opens it.
   */
  const isStdio = (resource: object): boolean => {
    try {
      const fd = (resource as { fd?: unknown }).fd;
      return fd === 0 || fd === 1 || fd === 2;
    } catch {
      return false;
    }
  };
  const hasRef = (resource: object): boolean => {
    try {
      const probe = (resource as { hasRef?: () => boolean }).hasRef;
      return typeof probe === "function" ? probe.call(resource) : true;
    } catch {
      return false;
    }
  };
  return {
    leaked: () => {
      if (hook === undefined) {
        return leakedResources(before, activeResources());
      }
      const types: string[] = [];
      for (const { type, resource } of created.values()) {
        if (!isStdio(resource) && hasRef(resource) && !types.includes(type)) {
          types.push(type);
        }
      }
      return types;
    },
    dispose: () => {
      for (const { type, resource, owned } of created.values()) {
        if (!owned || isStdio(resource) || !hasRef(resource)) {
          continue;
        }
        try {
          if (type === "Timeout") {
            clearTimeout(resource as unknown as NodeJS.Timeout);
          } else {
            (resource as { close?: () => void }).close?.();
          }
        } catch {
          // A handle that cannot be closed is left as it was: the finding has already been recorded.
        }
      }
    },
    stop: () => {
      stopped = true;
      hook?.disable();
    },
  };
};
