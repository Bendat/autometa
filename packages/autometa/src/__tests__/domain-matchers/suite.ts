// #region suite
import { defineSuite } from "@autometa/autometa";

import { toBeInStock, toBeMakeable } from "./in-stock";
import { toBePaidFor } from "./paid-order";
import { toBeRefusedWith } from "./refusal";

export const root = defineSuite({
  assertions: { matchers: { toBeInStock, toBeMakeable, toBePaidFor, toBeRefusedWith } },
});
// #endregion
