/**
 * Type-level playbook for the order request builder.
 *
 * Checked by this package's `type-check` script (run by `pnpm build` in CI);
 * never executed. Lines without a directive must compile; lines marked
 * `@ts-expect-error` must keep failing, otherwise the unused directive is
 * itself a compile error.
 */
import { OrderRequestBuilder } from "../builders/order-request.builder";
import type { OrderInput } from "../../../.api/src/types/domain.js";

type Assert<T extends true> = T;
type Equal<A, B> = (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2
  ? true
  : false;

export function orderRequestBuilderTypingPlaybook(builder: OrderRequestBuilder): void {
  // Variant, with, edit, variant: every step keeps the full builder type,
  // so variants are still available after with and edit.
  const afterVariant = builder.drink("Flat White");
  const afterWith = afterVariant.with({ loyaltyEmail: "member@example.com" });
  const afterEdit = afterWith.edit((order) => {
    order.items.push({ name: "Espresso" });
  });
  const afterVariantAgain = afterEdit.withMilk("oat").paidBy("tap");
  type _afterVariant = Assert<Equal<typeof afterVariant, OrderRequestBuilder>>;
  type _afterWith = Assert<Equal<typeof afterWith, OrderRequestBuilder>>;
  type _afterEdit = Assert<Equal<typeof afterEdit, OrderRequestBuilder>>;
  type _afterVariantAgain = Assert<Equal<typeof afterVariantAgain, OrderRequestBuilder>>;

  // build returns the DTO itself, not a promise.
  const built = afterVariantAgain.build();
  type _build = Assert<Equal<typeof built, OrderInput>>;

  // A typed table row is a Partial<OrderInput> when its columns are the contract's fields.
  const row: { loyaltyEmail: string } = { loyaltyEmail: "member@example.com" };
  builder.with(row);

  // Wrong-typed values are still rejected, before and after variants.
  // @ts-expect-error loyaltyEmail is string | null | undefined, not a number
  builder.drink("Flat White").with({ loyaltyEmail: 42 });
  // @ts-expect-error with() checks the value against the property type
  builder.withMilk("oat").with({ items: "Flat White" });
  // @ts-expect-error paidBy only accepts the API's payment methods
  builder.drink("Flat White").paidBy("cheque");
  // @ts-expect-error variant arguments keep their types after with
  builder.with({ loyaltyEmail: null }).withMilk(2);
  // @ts-expect-error methods that were never defined do not appear
  builder.drink("Flat White").asAdmin();
  // @ts-expect-error a contract field is not a builder member
  builder.loyaltyEmail("member@example.com");
  builder.edit((order) => {
    // @ts-expect-error the draft is the DTO: a wrong-typed field is rejected
    order.items.push({ name: 1 });
  });
}
