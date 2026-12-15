/* eslint-disable @typescript-eslint/no-non-null-assertion, @typescript-eslint/no-explicit-any */
/**
 * Type tests for `Builder`. Checked by this package's `type-check` script and never executed.
 * Lines without a directive must compile; lines marked `@ts-expect-error` must keep failing, because
 * an unused directive is itself a compile error.
 */
import { Builder } from "../index";
import type { BuilderConstructor, BuilderDefaults, BuilderDraft } from "../index";

type Assert<T extends true> = T;
type Equal<A, B> = (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2
  ? true
  : false;

interface Source {
  readonly db: string;
  table: string;
  pos: number;
}
interface Line {
  sku: string;
  qty: number;
}
interface Order {
  id: number;
  customer: string;
  status: "open" | "paid";
  source: Source;
  lines: Line[];
  tags: readonly string[];
  placedAt: Date;
  note?: string;
  audit?: { by: string };
}

const orderDefaults: BuilderDefaults<Order> = {
  id: () => 1,
  customer: "Ada",
  status: "open",
  source: { db: "cafe", table: "orders", pos: 0 },
  lines: [{ sku: "tea", qty: 1 }],
  tags: [],
  placedAt: () => new Date(0),
};

// -- defaults are a whole valid Order, checked against the type ---------------------------------

const OrderData = Builder.of<Order>({
  id: () => 1,
  customer: "Ada",
  status: "open",
  source: { db: "cafe", table: "orders", pos: 0 },
  lines: [{ sku: "tea", qty: 1 }],
  tags: [],
  placedAt: new Date(0),
});
export type _ofReturnsAConstructor = Assert<Equal<typeof OrderData, BuilderConstructor<Order>>>;

// @ts-expect-error a required field is missing
Builder.of<Order>({ id: 1, customer: "Ada" });
Builder.of<Order>({
  ...orderDefaults,
  // @ts-expect-error a field the contract does not have
  nope: 1,
});
Builder.of<Order>({
  ...orderDefaults,
  // @ts-expect-error a value of the wrong type
  customer: 7,
});
Builder.of<Order>({
  ...orderDefaults,
  // @ts-expect-error a literal outside the union
  status: "closed",
});
Builder.of<Order>({
  ...orderDefaults,
  // @ts-expect-error a supplier of the wrong type
  customer: () => 7,
});
// optional fields may be given, as a value or a supplier
Builder.of<Order>({ ...orderDefaults, note: "hello", audit: () => ({ by: "Ada" }) });

// -- the seed is a Partial<T> -------------------------------------------------------------------

new OrderData();
new OrderData({ customer: "Grace", note: "n" });
// @ts-expect-error a seed field of the wrong type
new OrderData({ customer: 7 });
// @ts-expect-error a seed field the contract does not have
new OrderData({ nope: 1 });

// -- variants are methods on a subclass; with and edit keep the subclass ------------------------

class OrderBuilder extends OrderData {
  paid() {
    return this.with({ status: "paid" });
  }
  rush() {
    return this.edit((order) => {
      order.tags.push("rush");
    });
  }
  line(sku: string, qty = 1) {
    return this.edit((order) => {
      order.lines.push({ sku, qty });
    });
  }
}

const base = new OrderBuilder();
export type _withKeepsSubclass = Assert<Equal<ReturnType<typeof base.with>, OrderBuilder>>;
export type _editKeepsSubclass = Assert<Equal<ReturnType<typeof base.edit>, OrderBuilder>>;
export type _variantKeepsSubclass = Assert<Equal<ReturnType<typeof base.paid>, OrderBuilder>>;
export type _variantsCompose = Assert<
  Equal<ReturnType<ReturnType<ReturnType<typeof base.paid>["rush"]>["paid"]>, OrderBuilder>
>;
const chained = base.paid().rush().line("scone", 2);
export type _chainKeepsSubclass = Assert<Equal<typeof chained, OrderBuilder>>;

// A subclass instance is a Builder<Order>
const asBuilder: Builder<Order> = base;
void asBuilder;

// -- build returns T, synchronously --------------------------------------------------------------

export type _buildIsT = Assert<Equal<ReturnType<typeof base.build>, Order>>;
const built: Order = base.build();
void built;

// -- with: a shallow Partial<T> -------------------------------------------------------------------

base.with({ customer: "Grace" });
base.with({});
// @ts-expect-error a field the contract does not have
base.with({ nope: 1 });
// @ts-expect-error a value of the wrong type
base.with({ status: "closed" });
// @ts-expect-error a nested value of the wrong type
base.with({ source: { db: "cafe", table: "orders", pos: "9" } });

// -- edit: the draft is T with readonly removed at every depth ------------------------------------

base.edit((order) => {
  order.source.pos = 99;
  order.source.db = "kitchen"; // readonly in Order, writable in the draft
  order.tags.push("rush"); // readonly string[] in Order, string[] in the draft
  order.lines[0]!.qty = 3;
  order.placedAt.setFullYear(2030); // a Date is still a Date
  order.note = "n";
  delete order.note;
});
// the callback's return value is ignored, so any return type is accepted
base.edit(() => 123);
base.edit((order) => order);

export type _draftRemovesReadonly = Assert<
  Equal<BuilderDraft<{ readonly a: { readonly b: readonly string[] } }>, { a: { b: string[] } }>
>;
export type _draftKeepsTuples = Assert<
  Equal<BuilderDraft<readonly [string, number]>, [string, number]>
>;
export type _draftKeepsDates = Assert<Equal<BuilderDraft<Date>, Date>>;
export type _draftKeepsOptional = Assert<
  Equal<BuilderDraft<{ readonly a?: { readonly b: string } }>, { a?: { b: string } }>
>;
export type _draftOfMapAndSet = Assert<
  Equal<
    BuilderDraft<{
      readonly m: ReadonlyMap<string, { readonly n: number }>;
      readonly s: ReadonlySet<string>;
    }>,
    { m: Map<string, { n: number }>; s: Set<string> }
  >
>;

base.edit((order) => {
  // @ts-expect-error the optional sub-object may be absent
  order.audit.by = "Ada";
});
base.edit((order) => {
  // @ts-expect-error a nested value of the wrong type
  order.source.pos = "9";
});
base.edit((order) => {
  // @ts-expect-error an array element of the wrong type
  order.lines.push({ sku: 1 });
});
base.edit((order) => {
  // @ts-expect-error a field the contract does not have
  order.nope = 1;
});

// -- contract fields are never builder members ----------------------------------------------------

// @ts-expect-error the builder has no accessor named after a field
base.customer;
// @ts-expect-error nor a setter
base.customer("Ada");

interface Clashing {
  defaults: string;
  set: number;
  build: boolean;
  edit: { with: string };
  seed: string;
}
class ClashingBuilder extends Builder.of<Clashing>({
  defaults: "d",
  set: 1,
  build: true,
  edit: { with: "w" },
  seed: "s",
}) {}
const clashing = new ClashingBuilder().with({ build: false, defaults: "x" }).build();
export type _clashingBuildIsT = Assert<Equal<typeof clashing, Clashing>>;
export type _clashingBuildField = Assert<Equal<typeof clashing.build, boolean>>;

// -- a variant method may share a name with a contract field --------------------------------------

class SharedName extends Builder.of<{ paid: boolean }>({ paid: false }) {
  paid() {
    return this.with({ paid: true });
  }
}
const sharedValue: boolean = new SharedName().paid().build().paid;
void sharedValue;

// -- with, edit and build are reserved: an override is a compile error ----------------------------

class OverridesBuild extends Builder.of<{ n: number }>({ n: 1 }) {
  // @ts-expect-error build is reserved (a method overriding a member)
  build() {
    return super.build();
  }
}
class OverridesWith extends Builder.of<{ n: number }>({ n: 1 }) {
  // @ts-expect-error with is reserved
  with(overrides: { n?: number }) {
    return super.with(overrides);
  }
}
class OverridesEdit extends Builder.of<{ n: number }>({ n: 1 }) {
  // @ts-expect-error edit is reserved, also as an arrow-function property
  edit = (change: (draft: { n: number }) => void) => {
    void change;
    return this;
  };
}
void [OverridesBuild, OverridesWith, OverridesEdit];

// -- a contract with a function-valued field is a compile error -----------------------------------

interface Handler {
  name: string;
  onDone: () => void;
}
// @ts-expect-error plain data only: field onDone is a function
Builder.of<Handler>({ name: "n", onDone: () => undefined });

interface Method {
  name: string;
  run(input: number): string;
}
// @ts-expect-error plain data only: a method is a function field
Builder.of<Method>({ name: "n", run: () => "x" });

interface Nested {
  name: string;
  deep: { items: { callback: (n: number) => void }[] };
}
// @ts-expect-error plain data only: a function nested at any depth
Builder.of<Nested>({ name: "n", deep: { items: [] } });

interface OptionalFn {
  name: string;
  hook?: () => void;
}
// @ts-expect-error plain data only: an optional function field
Builder.of<OptionalFn>({ name: "n" });

// the message names the field
export type _messageNamesTheField = Assert<
  Equal<
    Parameters<typeof Builder.of<Handler>>[0]["plain data only"],
    "Builder.of<T> holds plain data only: field onDone is a function. Build the data, then pass it to your class"
  >
>;
export type _messageNamesANestedField = Assert<
  Equal<
    Parameters<typeof Builder.of<Nested>>[0]["plain data only"],
    "Builder.of<T> holds plain data only: field deep.items[].callback is a function. Build the data, then pass it to your class"
  >
>;

// a class instance with methods is not plain data
class Address {
  street = "Main St";
  format() {
    return this.street;
  }
}
interface WithInstance {
  address: Address;
}
// @ts-expect-error plain data only: a class instance with methods
Builder.of<WithInstance>({ address: new Address() });

// plain data with Dates, Maps, Sets, tuples and unions is fine
interface Rich {
  at: Date;
  pattern: RegExp;
  byId: Map<string, { n: number }>;
  seen: Set<string>;
  bytes: Uint8Array;
  buffer: ArrayBuffer;
  big: bigint;
  nothing: null;
  readonlyList: readonly { readonly n: number }[];
  readonlyById: ReadonlyMap<string, readonly string[]>;
  readonlySeen: ReadonlySet<string>;
  pair: [string, number];
  maybe: string | undefined;
  anything: any;
  unknownValue: unknown;
  tree: Tree;
}
interface Tree {
  value: string;
  children: Tree[];
}
Builder.of<Rich>({
  at: new Date(0),
  pattern: /x/u,
  byId: new Map(),
  seen: new Set(),
  bytes: new Uint8Array([1]),
  buffer: new ArrayBuffer(1),
  big: 10n,
  nothing: null,
  readonlyList: [{ n: 1 }],
  readonlyById: new Map(),
  readonlySeen: new Set(),
  pair: ["a", 1],
  maybe: undefined,
  anything: 1,
  unknownValue: 1,
  tree: { value: "root", children: [] },
});

// -- the generic factory function pattern ---------------------------------------------------------

interface Change<Row> {
  op: "c" | "u" | "d";
  before: Row | null;
  after: Row | null;
  ts_ms: number;
}

function changeOf<Row extends object>(row: Row) {
  class ChangeEvent extends Builder.of<Change<Row>>({
    op: "c",
    before: null,
    after: row,
    ts_ms: () => Date.now(),
  }) {
    updatedFrom(before: Row) {
      return this.with({ op: "u", before });
    }
    deleted() {
      return this.edit((change) => {
        change.op = "d";
        change.before = change.after;
        change.after = null;
      });
    }
  }
  return new ChangeEvent();
}

function badChangeOf<Row extends object>(row: Row) {
  // @ts-expect-error the defaults are checked for every Row: "x" is not an op
  return Builder.of<Change<Row>>({
    op: "x",
    before: null,
    after: row,
    ts_ms: 1,
  });
}
void badChangeOf;

const deleted = changeOf<Line>({ sku: "tea", qty: 1 }).deleted();
export type _genericBuildIsChange = Assert<Equal<ReturnType<typeof deleted.build>, Change<Line>>>;
export type _genericKeepsSubclass = Assert<
  Equal<typeof deleted, ReturnType<typeof changeOf<Line>>>
>;
// @ts-expect-error the wrong row type
changeOf<Line>({ sku: "tea", qty: 1 }).updatedFrom({ sku: 1 });
// @ts-expect-error the wrong row type for the defaults
changeOf<Line>({ sku: 1 });

// -- a typed Gherkin table row is a Partial<T> when its columns are the contract's fields ---------

declare const rows: { customer: string; status: "open" | "paid" }[];
rows.map((row) => new OrderBuilder().with(row).build());
declare const wrongRows: { customer: string; status: string }[];
// @ts-expect-error a column typed wider than the contract's field
wrongRows.map((row) => new OrderBuilder().with(row).build());

// -- a type the suite does not own: readonly and optional fields, as libraries declare them --------

interface LibraryCharge {
  readonly id: string;
  readonly amount: { readonly value: number; readonly currency: "EUR" | "GBP" };
  readonly refunds: readonly { readonly id: string; readonly value: number }[];
  readonly metadata?: Readonly<Record<string, string>>;
  readonly receipt?: { readonly url: string };
  readonly createdAt: Date;
}

class ChargeBuilder extends Builder.of<LibraryCharge>({
  id: () => "ch_1",
  amount: { value: 450, currency: "EUR" },
  refunds: [],
  createdAt: new Date(0),
}) {
  refunded(value: number) {
    return this.edit((charge) => {
      charge.refunds.push({ id: "re_1", value });
    });
  }
}
const charge = new ChargeBuilder()
  .with({ metadata: { table: "4" } })
  .refunded(100)
  .edit((draft) => {
    draft.amount.value = 500; // readonly in the library's type, writable in the draft
    draft.metadata!["order"] = "7";
    draft.createdAt.setFullYear(2030);
  })
  .build();
export type _libraryBuildIsTheLibraryType = Assert<Equal<typeof charge, LibraryCharge>>;
export type _libraryBuildStaysReadonly = Assert<
  Equal<ReturnType<typeof charge.refunds.concat>, { readonly id: string; readonly value: number }[]>
>;
// @ts-expect-error the built value keeps the library's readonly
charge.amount.value = 1;
new ChargeBuilder().edit((draft) => {
  // @ts-expect-error an optional sub-object may be absent
  draft.receipt.url = "u";
});
new ChargeBuilder().edit((draft) => {
  draft.receipt = { url: "https://example.test/r" };
});

// -- a discriminated union: the defaults pick one branch ------------------------------------------

interface Circle {
  kind: "circle";
  radius: number;
}
interface Rectangle {
  kind: "rectangle";
  width: number;
  height: number;
}
type Shape = Circle | Rectangle;

class ShapeBuilder extends Builder.of<Shape>({ kind: "circle", radius: 1 }) {
  larger() {
    return this.edit((shape) => {
      if (shape.kind === "circle") shape.radius *= 2; // the draft narrows on the discriminant
    });
  }
}
const shape = new ShapeBuilder().larger().build();
export type _unionBuildIsTheUnion = Assert<Equal<typeof shape, Shape>>;

// the defaults must complete one branch
// @ts-expect-error neither branch: a circle without a radius
Builder.of<Shape>({ kind: "circle" });
// @ts-expect-error a discriminant that no branch has
Builder.of<Shape>({ kind: "triangle", radius: 1 });
// Awkward, and allowed: TypeScript does not report a field of the other branch as excess in a union
Builder.of<Shape>({ kind: "circle", radius: 1, width: 2 });

new ShapeBuilder().with({ radius: 3 });
// Awkward, and allowed by the types: the discriminant of a draft can be assigned, and a seed or an
// override may name the other branch. The default branch's fields stay in the state (see the
// reference page), so a variant that switches branch is better a builder of its own.
new ShapeBuilder().edit((draft) => {
  draft.kind = "rectangle";
});
new ShapeBuilder({ kind: "rectangle", width: 2, height: 3 });
new ShapeBuilder().with({ kind: "rectangle" });
// @ts-expect-error a discriminant that no branch has
new ShapeBuilder().with({ kind: "triangle" });

// one builder per branch keeps each state honest, and the union appears where it is used
const Rect = Builder.of<Rectangle>({ kind: "rectangle", width: 1, height: 1 });
const shapes: Shape[] = [new ShapeBuilder().build(), new Rect().with({ width: 4 }).build()];
void shapes;

// -- a builder builds one object: a list, a function or a primitive is not a contract ---------------
// @ts-expect-error an array root says what to do instead
Builder.of<number[]>([1, 2]);
// @ts-expect-error a readonly tuple
Builder.of<readonly [string, number]>(["a", 1]);
// @ts-expect-error a function root
Builder.of<() => string>(() => "a");
// @ts-expect-error a primitive root
Builder.of<string>("text");
// @ts-expect-error a number root
Builder.of<number>(1);
// @ts-expect-error an array, with the contract left to inference
Builder.of([1, 2]);
// @ts-expect-error a Map is not a record either
Builder.of(new Map<string, number>());

export type _arrayRootMessage = Assert<
  Equal<
    Parameters<typeof Builder.of<string[]>>[0]["plain data only"],
    "Builder.of<T> builds one object: T is an array, a function or a primitive. For a list, use an array of builders or a factory function"
  >
>;
