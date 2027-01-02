import type { BoundList, Button, Checkbox, Input, Link, Select } from "./bound";

declare const STATE: unique symbol;
export type StateName = "visible" | "hidden" | "enabled" | "disabled" | "checked" | "unchecked" | "editable" | "focused" | "empty";
/** A state an element can be expected to be in. */
export interface UIState<N extends StateName | "count"> {
  readonly [STATE]: N;
}

/** The states that mean something for each kind of bound element. */
export type StatesFor<S> = S extends Checkbox
  ? UIState<"visible" | "hidden" | "enabled" | "disabled" | "checked" | "unchecked" | "focused">
  : S extends Input | Select
    ? UIState<"visible" | "hidden" | "enabled" | "disabled" | "editable" | "focused" | "empty">
    : S extends Button | Link
      ? UIState<"visible" | "hidden" | "enabled" | "disabled" | "focused">
      : S extends BoundList<any>
        ? UIState<"visible" | "hidden" | "empty" | "count">
        : UIState<"visible" | "hidden">;

const KEY = Symbol.for("@autometa/playwright/state");

const value = <N extends StateName | "count">(name: N, count?: number): UIState<N> =>
  Object.freeze({ [KEY]: Object.freeze(count === undefined ? { name } : { name, count }) }) as unknown as UIState<N>;

/** The states of elements, as values: `state.hidden`, `state.checked`, `state.count(2)`. */
export const state = Object.freeze({
  visible: value("visible"),
  hidden: value("hidden"),
  enabled: value("enabled"),
  disabled: value("disabled"),
  checked: value("checked"),
  unchecked: value("unchecked"),
  editable: value("editable"),
  focused: value("focused"),
  empty: value("empty"),
  /** A list with this many items. */
  count: (items: number): UIState<"count"> => value("count", items),
});
