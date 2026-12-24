// #region suite
import { defineSuite } from "@autometa/autometa";

import { toBePaidFor } from "./paid-order";
import { toBeRefusedWith } from "./refusal";

export const root = defineSuite({
  assertions: { matchers: { toBePaidFor, toBeRefusedWith } },
});
// #endregion
