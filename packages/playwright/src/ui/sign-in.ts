// A role's saved sign-in: its action runs the first time a worker needs the role, in a fresh context, and the context's
// state is kept for every later participant of the role in the worker. In a Playwright test it is also saved under the
// project's output folder.
import { join } from "node:path";
import type { Browser, BrowserContext, BrowserContextOptions, Page } from "@playwright/test";

import type { ActionData } from "./action";
import { AM3706, UIError } from "./errors";
import { inStep, redact, runningTest } from "./host";
import type { Participant } from "./participants";
import { signInRecord, type RecordWriter } from "./records";

/** What `context.storageState()` gives, and `browser.newContext({ storageState })` takes. */
export type SavedState = Awaited<ReturnType<BrowserContext["storageState"]>>;

/**
 * The saved sign-ins of this worker (a Playwright worker is a process): per set of roles, then per role, action and
 * base URL. A sign-in that failed is dropped, so the next scenario that needs the role tries again.
 */
const saved = new WeakMap<object, Map<string, Promise<SavedState>>>();

export interface SignInRequest {
  readonly roles: object;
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

const fileName = (role: string, worker: number): string => `${role.replace(/[^A-Za-z0-9_-]+/g, "-")}.worker-${worker}.json`;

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
    const info = runningTest();
    const path = info === undefined ? undefined : join(info.project.outputDir, "sign-in", fileName(role, info.parallelIndex));
    const state = await context.storageState(path === undefined ? {} : { path });
    records.write(signInRecord({ role, action: action.name, device, startedAt }));
    return state;
  } catch (error) {
    records.write(signInRecord({ role, action: action.name, device, startedAt, error }));
    const message = error instanceof Error ? error.message : String(error);
    throw new UIError(AM3706, `The ${role} role's sign-in, "${action.name}", failed: ${message}`, { cause: error });
  } finally {
    await context?.close().catch(() => undefined);
  }
}

/** The role's saved sign-in state: signed in now, the first time the worker needs it, or the state kept since. */
export function savedSignIn(request: SignInRequest): Promise<SavedState> {
  const byRoles = saved.get(request.roles) ?? new Map<string, Promise<SavedState>>();
  saved.set(request.roles, byRoles);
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
