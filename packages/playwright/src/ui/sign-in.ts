// A role's saved sign-in: its action runs the first time a worker needs the role, in a fresh context, and the context's
// state is kept for every later participant of the role in the worker. In a Playwright test it is also saved under the
// project's output folder.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Browser, BrowserContext, BrowserContextOptions, Page } from "@playwright/test";

import { toPosix } from "@autometa/project/pure";

import type { ActionData } from "./action";
import { AM3706, UIError } from "./errors";
import { inStep, redact, runningTest } from "./host";
import type { Participant } from "./participants";
import { signInRecord, type RecordWriter } from "./records";

/** What `context.storageState()` gives, and `browser.newContext({ storageState })` takes. */
export type SavedState = Awaited<ReturnType<BrowserContext["storageState"]>>;

/** The fixture a sign-in belongs to: `participants-<n>`, numbered in the order the fixtures were declared in the worker. */
export interface SignInFixture {
  readonly id: string;
}

/**
 * The saved sign-ins of this worker (a Playwright worker is a process): per `participants(...)` fixture, then per role,
 * action and base URL. Two fixtures never share one, whatever their roles and actions are called: their actions may
 * sign in as different people. A sign-in that failed is dropped, so the next scenario that needs the role tries again.
 */
const saved = new WeakMap<SignInFixture, Map<string, Promise<SavedState>>>();

let declared = 0;

/** A new identity for a `participants(...)` fixture. */
export const signInFixture = (): SignInFixture => {
  declared += 1;
  return { id: `participants-${declared}` };
};

/**
 * Where a role's saved state is written: under the fixture's own folder, by a readable form of the role's name and a
 * short hash of the name itself, so that "staff.admin" and "staff admin" stay apart.
 */
export const signInFile = (outputDir: string, fixture: string, role: string, worker: number): string => {
  const readable = role.replace(/[^A-Za-z0-9_-]+/gu, "-");
  const hash = createHash("sha256").update(role).digest("hex").slice(0, 8);
  return join(outputDir, "sign-in", fixture, `${readable}-${hash}.worker-${worker}.json`);
};

/** Writes a saved state whole: into a file of its own beside the target, then renamed over it. */
export async function writeSavedState(file: string, state: SavedState): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(state, undefined, 2));
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export interface SignInRequest {
  readonly fixture: SignInFixture;
  readonly role: string;
  readonly action: ActionData;
  readonly browser: Browser;
  /** The role's context options, without its sign-in state. */
  readonly options: BrowserContextOptions;
  readonly baseURL: string | undefined;
  /** The role's device, for the record. */
  readonly device: string | undefined;
  readonly records: RecordWriter;
  /** The participant the action is run as: the role, in the sign-in context. */
  readonly participant: (context: BrowserContext, page: Page) => Participant;
}

async function signIn(request: SignInRequest): Promise<SavedState> {
  const { role, action, browser, options, records } = request;
  const startedAt = Date.now();
  const { device } = request;
  let context: BrowserContext | undefined;
  try {
    context = await browser.newContext(options);
    const page = await context.newPage();
    const me = request.participant(context, page);
    await inStep(redact(`${role} › ${action.name}`), async () => {
      await action.run(me);
    });
    const state = await context.storageState();
    const info = runningTest();
    if (info !== undefined) {
      await writeSavedState(signInFile(info.project.outputDir, request.fixture.id, role, info.parallelIndex), state);
    }
    records.write(signInRecord({ role, action: action.name, device, startedAt }));
    return state;
  } catch (error) {
    records.write(signInRecord({ role, action: action.name, device, startedAt, error }));
    const message = error instanceof Error ? error.message : String(error);
    // Paths shown to people use forward slashes, a path in the action's own error too.
    throw new UIError(AM3706, `The ${role} role's sign-in, "${action.name}", failed: ${toPosix(message)}`, { cause: error });
  } finally {
    await context?.close().catch(() => undefined);
  }
}

/** The role's saved sign-in state: signed in now, the first time the worker needs it, or the state kept since. */
export function savedSignIn(request: SignInRequest): Promise<SavedState> {
  const byRoles = saved.get(request.fixture) ?? new Map<string, Promise<SavedState>>();
  saved.set(request.fixture, byRoles);
  const key = JSON.stringify([request.role, request.action.name, request.baseURL ?? null]);
  const known = byRoles.get(key);
  if (known !== undefined) {
    return known;
  }
  const signing = signIn(request);
  byRoles.set(key, signing);
  signing.catch(() => {
    if (byRoles.get(key) === signing) {
      byRoles.delete(key);
    }
  });
  return signing;
}
