// #region playwright-spec
// The Playwright loader turns each imported feature file into `test.describe` blocks.
import "./features/opening.feature";
import "./features/menu.feature";
import "./features/ordering.feature";
import "./features/payment.feature";
import "./groups/orders/orders.feature";
import "./groups/orders/refusals/refusals.feature";
import "./groups/loyalty/loyalty.feature";
// #endregion
