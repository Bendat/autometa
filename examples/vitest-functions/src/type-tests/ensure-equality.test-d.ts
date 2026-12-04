/**
 * Type-level playbook for ensure's equality typing.
 *
 * Checked by this package's `type-check` script (run by `pnpm build` in CI);
 * never executed. A line without a directive must compile; a line marked
 * `@ts-expect-error` must keep failing, otherwise the unused directive is
 * itself a compile error.
 */
import type { HTTPResponse } from "@autometa/http";

import { ensure } from "../step-definitions";
import type { Order } from "../../../.api/src/types/domain.js";

export function equalityTypingPlaybook(
  order: Order,
  response: HTTPResponse<unknown>,
  statusFromStep: string,
  codeFromStep: number,
  pausedFromTable: boolean
): void {
  // Literal-union values compared with plain primitives from step arguments.
  // Before toBe accepted the widened primitive, both lines were errors
  // (string is not assignable to OrderStatus; number is not assignable to
  // StatusCode) and needed a cast such as ensure<string>(order.status).
  ensure(order.status).toBe(statusFromStep);
  ensure(response.status).toBe(codeFromStep);
  ensure(order.status).not.toBe(statusFromStep);

  // Exact literals keep compiling.
  ensure(order.status).toBe("queued");
  ensure(response.status).toBe(201);

  // Widening stays within the same primitive: a different primitive is still rejected.
  // @ts-expect-error a number can never equal an OrderStatus string
  ensure(order.status).toBe(404);
  // @ts-expect-error a string can never equal a numeric status code
  ensure(response.status).toBe("201");
  // @ts-expect-error a boolean can never equal an OrderStatus string
  ensure(order.status).toBe(pausedFromTable);

  // Object types are not widened, so mismatched shapes are still rejected.
  // @ts-expect-error Order#id is a string, not a number
  ensure({ id: order.id }).toBe({ id: 1 });
}
