import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { clearSecrets, redactError, registerSecrets } from "../index";
import { leaksOf } from "./reachable";

/**
 * `redactError` over the whole property model of an error: where a field lives, what kind of property it is, its flags and
 * the state of the object. A cell is one error with one field that holds the secret, set up that way. Every cell must:
 *
 * - not throw, and not come back as the stand-in for an error the walk gave up on (class, `name` and `code` are kept);
 * - hold the secret nowhere a reporter can read, by a scanner that knows nothing about the redactor;
 * - keep the field readable, masked, whether the masked value could be written to the error or a copy carries it.
 *
 * Combinations that cannot exist are dropped in `impossible`, with the reason.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const SECRET = "hunter2-hunter2";
const MASK = "‹TOKEN›";

type Where = "own" | "inherited (1 level up)" | "inherited (2 levels up)";
type Kind = "data" | "getter" | "getter and setter";
type State = "ordinary" | "non-extensible" | "sealed" | "frozen";
type Field = "message" | "stack" | "cause" | "detail" | "actual";

interface Flags {
  readonly writable?: boolean;
  readonly configurable: boolean;
}

interface Cell {
  readonly field: Field;
  readonly where: Where;
  readonly kind: Kind;
  readonly flags: Flags;
  readonly state: State;
}

const FIELDS: readonly Field[] = ["message", "stack", "cause", "detail", "actual"];
const WHERE: readonly Where[] = ["own", "inherited (1 level up)", "inherited (2 levels up)"];
const KINDS: readonly Kind[] = ["data", "getter", "getter and setter"];
const STATES: readonly State[] = ["ordinary", "non-extensible", "sealed", "frozen"];

const flagsOf = (kind: Kind): Flags[] =>
  kind === "data"
    ? [
        { writable: true, configurable: true },
        { writable: true, configurable: false },
        { writable: false, configurable: true },
        { writable: false, configurable: false },
      ]
    : [{ configurable: true }, { configurable: false }];

/** Why a cell cannot exist, or `undefined`. */
const impossible = ({ field, where, flags, state }: Cell): string | undefined => {
  if (field === "detail" && where !== "own") {
    return "a user field is an own field of the error (it is what the class or the test sets on the instance)";
  }
  if (where === "own" && (state === "sealed" || state === "frozen") && flags.configurable) {
    return `${state} makes every own property non-configurable`;
  }
  if (where === "own" && state === "frozen" && flags.writable === true) {
    return "frozen makes every own data property non-writable";
  }
  return undefined;
};

const cells: Cell[] = FIELDS.flatMap((field) =>
  WHERE.flatMap((where) =>
    KINDS.flatMap((kind) => flagsOf(kind).flatMap((flags) => STATES.map((state): Cell => ({ field, where, kind, flags, state }))))
  )
).filter((cell) => impossible(cell) === undefined);

const secretValue = (field: Field): (() => unknown) => {
  switch (field) {
    case "message":
      return () => `bad ${SECRET}`;
    case "stack":
      return () => `TypeError: boom\n    at ${SECRET}`;
    case "cause":
      return () => `cause ${SECRET}`;
    case "detail":
      return () => `detail ${SECRET}`;
    case "actual":
      // A getter that hands out a new object on every read.
      return () => ({ token: SECRET });
  }
};

const MASKED: Record<Field, unknown> = {
  message: `bad ${MASK}`,
  stack: undefined,
  cause: `cause ${MASK}`,
  detail: `detail ${MASK}`,
  actual: { token: MASK },
};

const descriptorOf = ({ field, kind, flags }: Cell): PropertyDescriptor => {
  const make = secretValue(field);
  const enumerable = field === "detail";
  if (kind === "data") {
    return { value: make(), ...(flags.writable === undefined ? {} : { writable: flags.writable }), configurable: flags.configurable, enumerable };
  }
  if (kind === "getter") {
    return { get: make, configurable: flags.configurable, enumerable };
  }
  let stored: unknown;
  return {
    get: () => stored ?? make(),
    set: (value: unknown) => {
      stored = value;
    },
    configurable: flags.configurable,
    enumerable,
  };
};

class Base extends TypeError {}

/** The error of a cell: a class three levels deep, with a `code`, the field set where the cell says, then the state applied. */
const build = (cell: Cell): { readonly error: Error; readonly Leaf: new () => Error } => {
  class Parent extends Base {}
  class Child extends Parent {}
  class Leaf extends Child {
    readonly code = "AM9100";
  }
  const error = new Leaf();
  // An own `stack` is the engine's accessor; an inherited one means the error has none of its own.
  if (cell.where !== "own" && cell.field === "stack") {
    Reflect.deleteProperty(error, "stack");
  }
  const holder = cell.where === "own" ? error : cell.where === "inherited (1 level up)" ? Child.prototype : Parent.prototype;
  Object.defineProperty(holder, cell.field, descriptorOf(cell));
  if (cell.state === "non-extensible") Object.preventExtensions(error);
  if (cell.state === "sealed") Object.seal(error);
  if (cell.state === "frozen") Object.freeze(error);
  return { error, Leaf };
};

const nameOf = ({ field, where, kind, flags, state }: Cell): string =>
  [
    field,
    where,
    kind,
    flags.writable === undefined ? "" : flags.writable ? "writable" : "read-only",
    flags.configurable ? "configurable" : "non-configurable",
    state,
  ]
    .filter((part) => part !== "")
    .join(" | ");

beforeEach(() => registerSecrets({ TOKEN: SECRET }));
afterEach(() => clearSecrets());

describe("redactError over the property model of an error", () => {
  it("covers a table of cells, with the impossible ones named", () => {
    expect(cells.length).toBeGreaterThan(300);
    const dropped = FIELDS.flatMap((field) =>
      WHERE.flatMap((where) => KINDS.flatMap((kind) => flagsOf(kind).flatMap((flags) => STATES.map((state): Cell => ({ field, where, kind, flags, state })))))
    ).filter((cell) => impossible(cell) !== undefined);
    expect(dropped.length + cells.length).toBe(FIELDS.length * WHERE.length * 8 * STATES.length);
  });

  it.each(cells.map((cell) => [nameOf(cell), cell] as const))("%s", (_name, cell) => {
    const { error, Leaf } = build(cell);
    let result: any;
    expect(() => {
      result = redactError(error);
    }).not.toThrow();

    // The error is itself, or a copy that carries its class, name and code: never the stand-in for an error given up on.
    expect(result).toBeInstanceOf(Leaf);
    expect(result.name).toBe("TypeError");
    expect(result.code).toBe("AM9100");
    expect(result.message === undefined || !String(result.message).includes("withheld")).toBe(true);

    // The secret is nowhere a reporter reads.
    expect(leaksOf(result, SECRET)).toEqual([]);

    // And what the field said is still readable, masked.
    if (cell.field === "stack") {
      expect(String(result.stack)).toContain(MASK);
    } else {
      expect(result[cell.field]).toEqual(MASKED[cell.field]);
    }
  });
});
