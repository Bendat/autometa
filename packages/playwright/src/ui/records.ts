// The activity records the participants fixture writes (`application/vnd.autometa.activity+json`, version 1, kind
// `browser`): one when a participant's browser opens, one when a role's saved sign-in runs. The details are in
// `summary`, which the v1 schema leaves open; `verb` says which record it is.
import { randomUUID } from "node:crypto";

import { toPosix } from "@autometa/project/pure";

/** The fields of an activity record of version 1 this package writes. */
export interface BrowserActivity {
  readonly version: 1;
  readonly id: string;
  readonly kind: "browser";
  readonly name: string;
  readonly startedAt: number;
  readonly durationMs: number;
  readonly status: "passed" | "failed";
  readonly summary: Readonly<Record<string, unknown>>;
  readonly error?: { readonly type?: string; readonly message: string };
}

/** Where records go: the step that is running. The writer masks secrets. */
export interface RecordWriter {
  write(record: BrowserActivity): void;
}

/** A failed activity's message is capped, as every record's is. */
const MESSAGE_LIMIT = 2000;

const errorOf = (error: unknown): NonNullable<BrowserActivity["error"]> => {
  // The Messages stream shows paths with forward slashes.
  const message = toPosix(error instanceof Error ? error.message : String(error));
  const type = error instanceof Error ? error.name : undefined;
  return { ...(type !== undefined ? { type } : {}), message: message.length > MESSAGE_LIMIT ? `${message.slice(0, MESSAGE_LIMIT)}…` : message };
};

const defined = (fields: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

export interface Join {
  readonly name: string;
  readonly role: string;
  /** Playwright's name for the browser: `chromium`, `firefox`, `webkit`. */
  readonly browser?: string | undefined;
  readonly device?: string | undefined;
  /** How the role signed in: a sign-in action, or a `storageState` file. */
  readonly signIn?: "action" | "file" | undefined;
  /** The default participant: Playwright's own page and context. */
  readonly own?: true;
  readonly startedAt?: number;
}

/** A participant's browser opened: who, as which role, in which browser or device. The scenario header lists them. */
export const joinRecord = (join: Join): BrowserActivity => {
  const startedAt = join.startedAt ?? Date.now();
  return {
    version: 1,
    id: `browser-${randomUUID()}`,
    kind: "browser",
    name: `${join.name} › join as ${join.role}`,
    startedAt,
    durationMs: Date.now() - startedAt,
    status: "passed",
    summary: defined({
      participant: join.name,
      role: join.role,
      verb: "join",
      browser: join.browser,
      device: join.device,
      signIn: join.signIn,
      context: join.own === true ? "playwright" : "own",
    }),
  };
};

export interface SignIn {
  readonly role: string;
  /** The sign-in action's name: never its arguments. */
  readonly action: string;
  readonly device?: string | undefined;
  readonly startedAt: number;
  readonly error?: unknown;
}

/** A role's saved sign-in ran, once for the worker: the action's name, and whether it passed. */
export const signInRecord = (signIn: SignIn): BrowserActivity => ({
  version: 1,
  id: `browser-${randomUUID()}`,
  kind: "browser",
  name: `${signIn.role} › ${signIn.action}`,
  startedAt: signIn.startedAt,
  durationMs: Date.now() - signIn.startedAt,
  status: signIn.error === undefined ? "passed" : "failed",
  summary: defined({ role: signIn.role, verb: "sign in", behaviour: signIn.action, device: signIn.device }),
  ...(signIn.error === undefined ? {} : { error: errorOf(signIn.error) }),
});
