import { assertionChecks, defineMatcher, httpChecks, type HttpResponseLike } from "@autometa/autometa";

/** What the café answers when it refuses an order. */
export type Refusal = HttpResponseLike & { data: { code: string } };

/** `ensure(reply).toBeRefusedWith(409, "out_of_stock")`: the status, then the code in the body. */
export const toBeRefusedWith = defineMatcher({
  check: (actual: Refusal, status: number, code: string) => {
    const refused = httpChecks.toHaveStatus(actual, status);
    if (!refused.pass) return refused;
    return assertionChecks.toBe(actual.data.code, code);
  },
});
