/**
 * Where the ordered report writes: the terminal report's own methods (`createTerminalReport`), generic so the order can be
 * tested with plain values.
 */
export interface OrderedTarget<View, ViewError> {
  scenario(view: View): void;
  failure(name: string, error: ViewError): void;
  note(line: string): void;
}

/**
 * The report of a run with workers (D-148 item 2). Feature files are written in the order they were handed out: the
 * earliest file still running "has the terminal", and what the others report is held until the file in front is done.
 * The block of a file is never broken by another's, the heading of a feature is written once, and a run reads like a
 * serial one.
 */
export interface OrderedReport<View, ViewError> {
  /** A scenario of file `index` ended. */
  scenario(index: number, view: View): void;
  /** Something of file `index` failed outside any scenario. */
  failure(index: number, name: string, error: ViewError): void;
  /** A line that belongs to file `index` and to no scenario. */
  note(index: number, line: string): void;
  /** File `index` has reported everything it will. The next file in order goes live, with what it held. */
  done(index: number): void;
  /** The run ends early: writes what is held, files in order. */
  flush(): void;
}

type Held<View, ViewError> =
  | { readonly kind: "scenario"; readonly view: View }
  | { readonly kind: "failure"; readonly name: string; readonly error: ViewError }
  | { readonly kind: "note"; readonly line: string };

/**
 * Makes the report of `files` feature files. They are written in the order they were handed out: `handout` lists their numbers
 * in that order (the serial files come last, D-146), and defaults to the order they are numbered. Everything the report is
 * told is about a file's number.
 */
export function createOrderedReport<View, ViewError>(
  files: number,
  target: OrderedTarget<View, ViewError>,
  handout: readonly number[] = Array.from({ length: files }, (_, index) => index)
): OrderedReport<View, ViewError> {
  const position = new Map<number, number>(handout.map((file, at) => [file, at]));
  const held: Array<Array<Held<View, ViewError>>> = Array.from({ length: files }, () => []);
  const finished = new Array<boolean>(files).fill(false);
  /** The file that has the terminal: the earliest that is not done. */
  let front = 0;

  const write = (entry: Held<View, ViewError>): void => {
    switch (entry.kind) {
      case "scenario":
        target.scenario(entry.view);
        break;
      case "failure":
        target.failure(entry.name, entry.error);
        break;
      case "note":
        target.note(entry.line);
        break;
    }
  };

  const drain = (index: number): void => {
    const entries = held[index] ?? [];
    held[index] = [];
    for (const entry of entries) {
      write(entry);
    }
  };

  const accept = (index: number, entry: Held<View, ViewError>): void => {
    if (index === front) {
      write(entry);
    } else {
      held[index]?.push(entry);
    }
  };

  const accepted = (file: number, entry: Held<View, ViewError>): void => {
    const at = position.get(file);
    if (at !== undefined) {
      accept(at, entry);
    }
  };

  return {
    scenario: (index, view) => accepted(index, { kind: "scenario", view }),
    failure: (index, name, error) => accepted(index, { kind: "failure", name, error }),
    note: (index, line) => accepted(index, { kind: "note", line }),
    done(file) {
      const index = position.get(file);
      if (index === undefined || finished[index] === true || index < 0 || index >= files) {
        return;
      }
      finished[index] = true;
      // The file in front going live writes what it held; one that is also done goes on to the next.
      while (front < files && finished[front] === true) {
        front += 1;
        if (front < files) {
          drain(front);
        }
      }
    },
    flush() {
      for (let index = 0; index < files; index += 1) {
        drain(index);
      }
    },
  };
}
