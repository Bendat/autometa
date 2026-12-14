/**
 * Type-level playbook for the order request builder.
 *
 * Checked by this package's `type-check` script (run by `pnpm build` in CI);
 * never executed. Lines without a directive must compile; lines marked
 * `@ts-expect-error` must keep failing, otherwise the unused directive is
 * itself a compile error.
 */
import type { MaybePromise } from "@autometa/autometa/dto";

import {
  orderRequest,
  type OrderRequestBuilder,
} from "../builders/order-request.builder";
import type { OrderInput } from "../../../.api/src/types/domain.js";

type Assert<T extends true> = T;
type Equal<A, B> = (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2
  ? true
  : false;

export function orderRequestBuilderTypingPlaybook(builder: OrderRequestBuilder): void {
  // Custom -> generated -> custom: every step keeps the full builder type,
  // so custom methods are still available after generated setters/helpers.
  const afterCustom = builder.drink("Flat White");
  const afterGeneratedSetter = afterCustom.loyaltyEmail("member@example.com");
  const afterGeneratedHelper = afterGeneratedSetter.append("items", { name: "Espresso" });
  const afterCustomAgain = afterGeneratedHelper.withMilk("oat").paidBy("tap");
  type _afterCustom = Assert<Equal<typeof afterCustom, OrderRequestBuilder>>;
  type _afterGeneratedSetter = Assert<Equal<typeof afterGeneratedSetter, OrderRequestBuilder>>;
  type _afterGeneratedHelper = Assert<Equal<typeof afterGeneratedHelper, OrderRequestBuilder>>;
  type _afterCustomAgain = Assert<Equal<typeof afterCustomAgain, OrderRequestBuilder>>;

  // buildSync returns the DTO; build may return a promise and must be awaited.
  const built = afterCustomAgain.buildSync();
  type _buildSync = Assert<Equal<typeof built, OrderInput>>;
  type _build = Assert<Equal<ReturnType<OrderRequestBuilder["build"]>, MaybePromise<OrderInput>>>;
  type _defaultSync = Assert<Equal<ReturnType<typeof orderRequest.defaultSync>, OrderInput>>;

  // Wrong-typed values are still rejected, before and after custom calls.
  // @ts-expect-error loyaltyEmail is string | null | undefined, not a number
  builder.drink("Flat White").loyaltyEmail(42);
  // @ts-expect-error set() checks the value against the property type
  builder.withMilk("oat").set("items", "Flat White");
  // @ts-expect-error paidBy only accepts the API's payment methods
  builder.drink("Flat White").paidBy("cheque");
  // @ts-expect-error custom method arguments keep their types after generated calls
  builder.loyaltyEmail(null).withMilk(2);
  // @ts-expect-error methods that were never defined do not appear
  builder.drink("Flat White").asAdmin();
}
