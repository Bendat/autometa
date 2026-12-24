/**
 * Puts one record on the running step or hook for each assertion, by the path `attach()` takes (`@autometa/executor`'s
 * attach API, read from shared state as `@autometa/http`'s ledger reads it). Outside a run, nothing happens.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";

import { currentStepScope, type StepScopeLike } from "../soft/scope";
import type { AssertionEntry, FoldedFailure } from "./entry";
import { recordMode } from "./modes";

/** The media type `@autometa/messages` reserves for the record (`ASSERTION_MEDIA_TYPE`); a test keeps them equal. */
export const RECORD_MEDIA_TYPE = "application/vnd.autometa.assertion+json";

/** The most rows one step or hook lists, before the rest is counted instead. Failures may take as many again. */
export const ROW_LIMIT = 200;
/** The most failures a folded row lists. */
const FOLD_LIMIT = 20;

interface AttachApi {
  tryGetAttachmentContext(): { readonly pickle?: unknown } | undefined;
  attach(data: string, mediaType: string): Promise<void>;
}

const attachApi = sharedState<AttachApi>("@autometa/executor/attach-api", 1, "@autometa/assertions");

/** What one step or hook has recorded so far. */
interface Book {
  rows: number;
  omittedPassed: number;
  omittedFailed: number;
  readonly pending: Promise<unknown>[];
}

const books = new WeakMap<StepScopeLike, Book>();

function send(api: AttachApi, entry: AssertionEntry): Promise<unknown> {
  // A record that cannot be delivered is not the assertion's failure.
  return api.attach(JSON.stringify({ version: 1, ...entry }), RECORD_MEDIA_TYPE).catch(() => undefined);
}

function bookFor(api: AttachApi): Book | undefined {
  const scope = currentStepScope();
  if (scope === undefined) {
    return undefined;
  }
  const existing = books.get(scope);
  if (existing !== undefined) {
    return existing;
  }
  const book: Book = { rows: 0, omittedPassed: 0, omittedFailed: 0, pending: [] };
  books.set(scope, book);
  // The step's end runs outside the attachment context, which the counting row is sent from.
  const inContext = AsyncLocalStorage.snapshot();
  scope.onStepEnd(async () => {
    const { omittedPassed: passed, omittedFailed: failed } = book;
    if (passed + failed > 0) {
      inContext(() => {
        book.pending.push(
          send(api, {
            matcher: "omitted",
            mode: "hard",
            passed: failed === 0,
            omitted: { passed, ...(failed > 0 ? { failed } : {}) },
          })
        );
      });
    }
    await Promise.all(book.pending);
    return undefined;
  });
  return book;
}

/** The elements of one `each()`, folded into its one row. */
export class Fold {
  private readonly failed = new Set<number>();
  private readonly failures: FoldedFailure[] = [];
  public checked = 0;
  /** Whether a value was masked in any of the listed failures. */
  public masked = false;
  private index = -1;

  public element(index: number): void {
    this.index = index;
    this.checked += 1;
  }

  public add(entry: AssertionEntry): void {
    if (entry.passed) {
      return;
    }
    this.failed.add(this.index);
    this.masked ||= entry.masked === true;
    if (this.failures.length < FOLD_LIMIT) {
      this.failures.push({
        index: this.index,
        matcher: entry.matcher,
        ...(entry.label !== undefined ? { label: entry.label } : {}),
        message: entry.failure?.message ?? "",
      });
    }
  }

  public get hasFailedElement(): boolean {
    return this.failed.has(this.index);
  }

  public result(total: number): NonNullable<AssertionEntry["folded"]> {
    return {
      checked: this.checked,
      failed: this.failed.size,
      total,
      ...(this.failures.length > 0 ? { failures: this.failures } : {}),
    };
  }
}

/** The folds that are collecting now, innermost last. A fold is synchronous, so a stack is all it takes. */
const folds: Fold[] = [];

/** Whether a row written now would be folded into another. */
export const isFolding = (): boolean => folds.length > 0;

export function folding<R>(fold: Fold, run: () => R): R {
  folds.push(fold);
  try {
    return run();
  } finally {
    folds.pop();
  }
}

/** The api to record with, when the caller is in a step or hook of a run and nothing keeps it quiet. */
function target(): AttachApi | undefined {
  if (recordMode().silent) {
    return undefined;
  }
  const api = attachApi.read();
  return api?.tryGetAttachmentContext()?.pickle !== undefined ? api : undefined;
}

export const isRecording = (): boolean => target() !== undefined;

/**
 * Whether a passing assertion made now would be listed. When not, it is counted here and its record need not be built
 * (a location and a rendering for each of ten thousand assertions would be slow).
 */
export function wantsPass(): boolean {
  const api = target();
  if (api === undefined || folds.length > 0) {
    return false;
  }
  const book = bookFor(api);
  if (book !== undefined && book.rows >= ROW_LIMIT) {
    book.omittedPassed += 1;
    return false;
  }
  return true;
}

/** Records `entry` on the running step or hook, or in the fold that is collecting. */
export function record(entry: AssertionEntry): void {
  const api = target();
  if (api === undefined) {
    return;
  }
  const fold = folds[folds.length - 1];
  if (fold !== undefined) {
    fold.add(entry);
    return;
  }
  const book = bookFor(api);
  if (book === undefined) {
    void send(api, entry);
    return;
  }
  if (book.rows >= (entry.passed ? ROW_LIMIT : ROW_LIMIT * 2)) {
    if (entry.passed) {
      book.omittedPassed += 1;
    } else {
      book.omittedFailed += 1;
    }
    return;
  }
  book.rows += 1;
  book.pending.push(send(api, entry));
}
