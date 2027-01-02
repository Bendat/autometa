import { defineSuite } from "@autometa/suite-tree";
import type { HttpOperationReplies } from "../index";
import { lastHttpResponse } from "../ledger/ledger";
import type { HTTPResponse } from "../http-response";
import { httpClient } from "../runner";

// Type-level tests: checked by `pnpm --filter @autometa/http type-check` (nothing here runs).
// What `ensure.http.last({ operationId })` and `lastHttpResponse` answer, once a project declares its operations.

interface Order {
  readonly id: string;
}
interface Refusal {
  readonly reason: string;
}

declare module "../ledger/replies" {
  interface HttpOperationReplies {
    repliesTestGetOrder: { 200: Order; 404: Refusal };
  }
}
const _declared: keyof HttpOperationReplies = "repliesTestGetOrder";

const reply = lastHttpResponse({ operationId: "repliesTestGetOrder" });
if (reply.status === 200) {
  const _order: Order = reply.data;
  // @ts-expect-error a 200 is not a refusal
  const _refusal: Refusal = reply.data;
  void [_order, _refusal];
}
if (reply.status === 404) {
  const _refusal: Refusal = reply.data;
  void _refusal;
}
// An operation the project did not declare, and a filter with none, answer as before.
const _other: HTTPResponse<unknown> = lastHttpResponse({ operationId: "somethingElse" });
const _byPath = lastHttpResponse({ method: "GET", path: "/orders" });
// @ts-expect-error nothing is known of its body
const _body: Order = _byPath.data;

const root = defineSuite({
  fixtures: () => ({ http: httpClient({ baseUrl: "https://cafe.test" }) }),
});

root.Then("the order was read", ({ ensure }) => {
  const read = ensure.http.last({ operationId: "repliesTestGetOrder" }).value;
  const _id: string = ensure(read).toHaveStatus(200).value.data.id;
  // @ts-expect-error the order has no such field
  ensure(read).toHaveStatus(200).value.data.total;
  const negated = ensure.not.http.last({ operationId: "repliesTestGetOrder" });
  negated.toHaveStatus(500);
  void _id;
});
void [_declared, _other, _body];
