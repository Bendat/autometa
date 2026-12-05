import { createHook } from "node:async_hooks";
import childProcess from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  INTROSPECTION_STATE_KEY,
  type IntrospectionGuardError,
  type IntrospectionState,
} from "./introspect-guard";
import {
  AM1101,
  AM1102,
  AM1103,
  AM1104,
  AM1105,
  AM1108,
  AM1109,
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
 * - **The idle check** compares the process's active resources before and after each import and
 *   records a timer, socket or server that is still running.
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
class DetectorError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "IntrospectionDetectorError";
    this.code = code;
  }
}

interface Finding {
  readonly code: string;
  readonly severity: DiagnosticSeverity;
  readonly file: string;
  readonly line?: number;
  readonly detail?: string;
}

/** Findings that mean a call was stopped, so the file's definitions are partial or unknown. */
const STOPPING_CODES: ReadonlySet<string> = new Set([AM1101, AM1103, AM1104, AM1108]);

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

/** Functions whose second path argument is written too. */
const TWO_PATH_FUNCTIONS: ReadonlySet<string> = new Set(["rename", "renameSync", "copyFile", "copyFileSync"]);

const posix = (path: string): string => path.split("\\").join("/");

const trimTrailingSlashes = (path: string): string => {
  let end = path.length;
  while (end > 0 && path[end - 1] === "/") {
    end -= 1;
  }
  return path.slice(0, end);
};

/** The file and line a stack frame names, when it names one. Works on V8 frames, with or without a function name. */
const frameLocation = (frame: string): { readonly file: string; readonly line?: number } | undefined => {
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
  for (let part = 0; part < 2; part += 1) {
    const colon = text.lastIndexOf(":");
    const tail = colon === -1 ? "" : text.slice(colon + 1);
    if (tail.length === 0 || !/^\d+$/u.test(tail)) {
      break;
    }
    if (part === 1) {
      line = Number(tail);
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
  return line !== undefined ? { file: text, line } : { file: text };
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
      return location;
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
  const globals = globalThis as unknown as Record<symbol, IntrospectionState | undefined>;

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
  const restore: Array<() => void> = [];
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
    replace(childProcess, name, () => (...args) => block("spawn", String(args[0] ?? name)));
  }
  replace(net.Socket.prototype, "connect", () =>
    function connect(...args: unknown[]): never {
      return block("connect", describeEndpoint(args));
    }
  );
  replace(net.Server.prototype, "listen", () =>
    function listen(...args: unknown[]): never {
      return block("listen", describeEndpoint(args));
    }
  );

  const isWritable = (path: string): boolean => {
    const normal = posix(resolve(path));
    return normal.includes("/node_modules/.cache/") || writable.some((folder) => normal === folder || normal.startsWith(`${folder}/`));
  };
  const writeGuard = (name: string, args: unknown[]): void => {
    const targets = TWO_PATH_FUNCTIONS.has(name) ? [args[0], args[1]] : [args[0]];
    for (const value of targets) {
      const path = pathOf(value);
      if (path !== undefined && !isWritable(path)) {
        block("write", path);
      }
    }
  };
  for (const name of FS_WRITE_FUNCTIONS) {
    replace(fs, name, (original) => function guarded(this: unknown, ...args: unknown[]) {
      writeGuard(name, args);
      return original.apply(this, args);
    });
  }
  for (const name of FS_PROMISE_WRITE_FUNCTIONS) {
    replace(fs.promises, name, (original) => function guarded(this: unknown, ...args: unknown[]) {
      writeGuard(name, args);
      return original.apply(this, args);
    });
  }
  syncBuiltinESMExports();

  // --- layer 3: the env proxy
  const realEnv = process.env;
  const stackLimit = Error.stackTraceLimit;
  process.env = new Proxy(realEnv, {
    get(target, key) {
      if (typeof key !== "string") {
        return target[key as unknown as string];
      }
      // The first two lines are "Error" and this trap; the next frame is whoever read the variable.
      const stack = (new Error().stack ?? "").split("\n").slice(2).join("\n");
      const frame = projectFrame(root, true, stack);
      if (frame !== undefined) {
        record("env", key, frame);
        if (options.detectors === "error") {
          throw new DetectorError(AM1102, `${INTROSPECTION_RULES[AM1102]?.summary ?? ""}: ${key}`);
        }
      }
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
  const imported: unknown[] = [];
  const incomplete: string[] = [];
  const diagnostics: ProjectDiagnostic[] = [];
  const toDiagnostic = (finding: Finding): ProjectDiagnostic => ({
    code: finding.code as ProjectDiagnostic["code"],
    severity: finding.severity,
    message: `${INTROSPECTION_RULES[finding.code]?.summary ?? "A project file broke the loading contract"}${finding.detail && finding.code !== AM1109 ? ` (${finding.detail.split("\n")[0]})` : ""}. ${INTROSPECTION_RULES[finding.code]?.fix ?? ""}`.trim(),
    file: posix(display(finding.file)),
    ...(finding.line !== undefined ? { line: finding.line } : {}),
    ...(finding.detail !== undefined ? { detail: finding.detail } : {}),
  });

  globals[INTROSPECTION_STATE_KEY] = state;
  restore.push(() => {
    globals[INTROSPECTION_STATE_KEY] = undefined;
  });
  try {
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
        const stack = reason instanceof Error ? reason.stack ?? reason.message : String(reason);
        findings.push({
          code: known ? code : AM1109,
          severity: known && code !== AM1109 && code !== AM1108 ? (options.detectors === "error" ? "error" : "warning") : "error",
          file,
          detail: known ? (reason instanceof Error ? reason.message : String(reason)) : `${readableStack(stack, root)}${resolutionHint(stack)}`,
        });
      }
      const leaked = tracker.leaked();
      tracker.stop();
      if (leaked.length > 0) {
        findings.push({
          code: AM1105,
          severity: options.detectors === "error" ? "error" : "warning",
          file,
          detail: leaked.join(", "),
        });
      }

      // A call a detector blocked, or the guard refused, is already a finding, and the error the file
      // then failed on is its consequence. Any other failure is the file's own: AM1109.
      const explained = findings.some((finding) => STOPPING_CODES.has(finding.code));
      if (failure !== undefined && !explained && !isIntrospectionError(failure)) {
        const stack = failure instanceof Error ? failure.stack ?? failure.message : String(failure);
        findings.push({
          code: AM1109,
          severity: "error",
          file,
          detail: `${readableStack(stack, root)}${resolutionHint(stack)}`,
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
    tracker?.stop();
    for (const undo of restore.reverse()) {
      undo();
    }
    syncBuiltinESMExports();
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

const isIntrospectionError = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return error instanceof Error && (code === AM1108 || (typeof code === "string" && code.startsWith("AM11")));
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
  /** Stops tracking. Safe to call more than once. */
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
  const created = new Map<number, { readonly type: string; readonly resource: object }>();
  let stopped = false;
  let hook: ReturnType<typeof createHook> | undefined;
  try {
    hook = createHook({
      init(asyncId, type, _trigger, resource) {
        const name = HANDLE_TYPES[type];
        if (name === undefined || stopped) {
          return;
        }
        if (projectFrame(root, false) !== undefined) {
          created.set(asyncId, { type: name, resource });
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
        if (hasRef(resource) && !types.includes(type)) {
          types.push(type);
        }
      }
      return types;
    },
    stop: () => {
      stopped = true;
      hook?.disable();
      created.clear();
    },
  };
};
