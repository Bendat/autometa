// Element states are one typed object, and each kind takes only the states that mean something for it.
import {
  state,
  type BoundList, type BoundPage, type Button, type Checkbox, type Input, type Select, type StatesFor, type Text, type UIState,
} from "@autometa/playwright/ui";
import { claim, type Equal } from "./expect";

const checkbox: StatesFor<Checkbox>[] = [state.checked, state.unchecked, state.disabled, state.focused, state.hidden];
const input: StatesFor<Input>[] = [state.editable, state.empty, state.enabled];
const select: StatesFor<Select>[] = [state.editable, state.empty];
const button: StatesFor<Button>[] = [state.visible, state.disabled, state.focused];
const list: StatesFor<BoundList<{}>>[] = [state.count(2), state.empty, state.hidden];
const label: StatesFor<Text>[] = [state.visible, state.hidden];
const view: StatesFor<BoundPage<{}>>[] = [state.visible];
claim<Equal<ReturnType<typeof state.count>, UIState<"count">>>();

// @ts-expect-error: a button cannot be checked
const a: StatesFor<Button> = state.checked;
// @ts-expect-error: text has no disabled state
const b: StatesFor<Text> = state.disabled;
// @ts-expect-error: only a list has a count
const c: StatesFor<Checkbox> = state.count(1);
// @ts-expect-error: a checkbox is not editable
const d: StatesFor<Checkbox> = state.editable;
// @ts-expect-error: a list is not enabled
const e: StatesFor<BoundList<{}>> = state.enabled;

export { a, b, c, d, e, button, checkbox, input, label, list, select, view };
