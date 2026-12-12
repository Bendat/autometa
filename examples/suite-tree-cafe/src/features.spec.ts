// The Playwright loader turns each imported feature file into `test.describe` blocks.
import "./features/root.feature";
import "./features/hoisted-tag.feature";
import "./groups/api/api.feature";
import "./groups/api/helper-fixture.feature";
import "./groups/api/example/ordering.feature";
import "./groups/api/example/rules.feature";
import "./groups/api/other/ordering.feature";
import "./groups/api/orders/orders.feature";
import "./groups/api/orders/refunds/refunds.feature";
import "./groups/api/bills/bills.feature";
import "./groups/api/tabs/tabs.feature";
import "./groups/api/tabs/receipts.feature";
import "./groups/api/mapped/mapped.feature";
import "./groups/api/technical/technical.feature";
import "./groups/loyalty/loyalty.feature";
import "./groups/loyalty/gold/gold.feature";
