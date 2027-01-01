import type { HookKind, ScenarioEventStatus, ScenarioOutcome } from "@autometa/events";

/**
 * The scenario view: what any Autometa report shows of one scenario. It is plain data (it survives
 * `JSON.stringify` and `JSON.parse` unchanged), versioned, and every string in it has been through the
 * redactor, so a report can print it as it is.
 *
 * This module has no runtime code: a report that only wants the shape imports the types from
 * `@autometa/messages/view` and loads nothing.
 */

/** A place in a file. `file` is relative to the project root and written with forward slashes. */
export interface ViewLocation {
  readonly file: string;
  /** One-based. */
  readonly line: number;
  /** One-based. */
  readonly column?: number;
}

export type ViewLogLevel = "debug" | "info" | "warn" | "error";

/** One line of what a step or hook wrote: `log(...)` (source `log`) or the console (source `console`). */
export interface ViewLogEntry {
  readonly level: ViewLogLevel;
  readonly source: "log" | "console";
  readonly text: string;
  /** Milliseconds since the epoch. */
  readonly at: number;
}

/** What a step or hook attached; `bytes` is its size. */
export interface ViewAttachment {
  readonly name?: string;
  readonly fileName?: string;
  readonly mediaType: string;
  readonly bytes: number;
  /**
   * The text of what was attached, **masked**: only in the views a load keeps as examples (the load-summary record's
   * `exemplars`). Never a binary body, and never a value the run masks. At most 8,192 characters of one and 32,768 of
   * all of a view's: a longer JSON body is left out, and other text is cut. `createScenarioViews` sets none.
   */
  readonly body?: string;
}

/** One line of a stack. */
export interface ViewFrame {
  /** The frame as printed, with the file relative to the project root: `at fn (src/a.steps.ts:3:9)`. */
  readonly text: string;
  /** Absent for a frame that names no file (`at new Promise (<anonymous>)`). */
  readonly location?: ViewLocation;
  /** The frame is Node's or Autometa's, not the project's (the rule is `isFrameworkStackFile` from `@autometa/errors/node`, which the caller of `createScenarioViews` passes in). */
  readonly framework: boolean;
}

export interface ViewError {
  /** The thrown error's own name, so `EnsureError` and not the wrapper the runner put around it. */
  readonly name: string;
  /** The whole message, as thrown. */
  readonly message: string;
  /** A `DiagnosticError`'s code, such as `AM2502`. */
  readonly code?: string;
  /** The first frame that is the project's. Absent when the stack has none (a timeout, say). */
  readonly location?: ViewLocation;
  /** Every frame of the stack, in order. */
  readonly frames: readonly ViewFrame[];
}

export interface ViewItem {
  readonly kind: "step" | "hook";
  /** The step's keyword as written, with its trailing space (`Given `). A hook has none. */
  readonly keyword?: string;
  /** The step's text, or the hook's label (`Before: open the till`). */
  readonly text: string;
  /**
   * A hook's kind, as its events say it (`beforeStep`): where it ran is said by the kind, never by its place among the
   * steps. Absent from a step, from a hook whose kind the events do not know, and from views written before it was
   * added: then the label says all there is.
   */
  readonly hook?: HookKind;
  /** `"background"` for a step that comes from the feature's or the rule's Background. */
  readonly origin?: "background";
  readonly status: "passed" | "failed" | "skipped" | "running";
  readonly durationMs?: number;
  /** The step's line in the feature file, or the hook's source. */
  readonly location?: ViewLocation;
  /** The step definition, when the caller of `createScenarioViews` can say where it is. */
  readonly definition?: ViewLocation;
  readonly error?: ViewError;
  readonly logs: readonly ViewLogEntry[];
  readonly attachments: readonly ViewAttachment[];
}

export interface ViewAttempt {
  /** Zero-based, as `attempt` is in the events. */
  readonly attempt: number;
  readonly repeat?: { readonly index: number; readonly of: number };
  readonly status: ScenarioEventStatus | "running";
  readonly durationMs?: number;
  /** Why the scenario did not run (`tag-filter`, `skip-mode`, ...), or the reason a step left it pending. */
  readonly reason?: string;
  /** Every step and every hook of the scenario, in the order they ran. A step that did not run is `skipped`. */
  readonly items: readonly ViewItem[];
  /** A failure no item owns: the scenario timed out, say. */
  readonly error?: ViewError;
  /** Written outside any step or hook. */
  readonly logs: readonly ViewLogEntry[];
}

export interface ViewHeading {
  /** As written in the feature file, without the colon: `Feature`, or its word in the file's language. */
  readonly keyword: string;
  readonly name: string;
}

export interface ScenarioView {
  readonly version: 1;
  readonly feature: ViewHeading & { readonly uri?: string };
  readonly rule?: ViewHeading;
  /** Set for a row of a Scenario Outline: the outline's own heading. */
  readonly outline?: ViewHeading;
  /** Set for a row of a Scenario Outline. */
  readonly example?: {
    /** Zero-based: the row's place in its Examples table. */
    readonly index: number;
    /** The row, by column name. */
    readonly values?: Readonly<Record<string, string>>;
  };
  /** `Scenario`, `Example` or the word in the file's language. A row of an outline is `Example`. */
  readonly keyword: string;
  readonly name: string;
  readonly location?: ViewLocation;
  readonly tags: readonly string[];
  readonly attempts: readonly ViewAttempt[];
  /** What the run concludes about the scenario over every attempt. */
  readonly outcome?: ScenarioOutcome;
}
