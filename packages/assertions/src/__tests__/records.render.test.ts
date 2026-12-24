import { inspect } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";

import { registerSecrets } from "../../../env/src/redact";
import { cap, comparedValue, expectedText, watchingMasks } from "../record/render";

beforeAll(() => {
  registerSecrets({ DOOR_CODE: "735190" });
});

describe("a primitive in a record", () => {
  it.each([0, -0, 1.5, Number.NaN, Infinity, 1e21, true, false, null, "Latte", "two\nlines", 'a "quoted" word', ""])(
    "is written as `inspect` writes it: %o",
    (value) => {
      expect(comparedValue(value)).toEqual({ actual: inspect(value, { breakLength: 80 }) });
    }
  );

  it("is written as before for `undefined`, a bigint and a symbol", () => {
    expect(expectedText([undefined, 2n, Symbol("cup")])).toBe("undefined, 2, Symbol(cup)");
  });

  it.each([735190, "735190", 735190n])("is masked when it is a registered secret, whatever its type: %o", (value) => {
    const { result, masked } = watchingMasks(() => [comparedValue(value)?.actual, expectedText([value])]);
    expect(JSON.stringify(result)).not.toContain("735190");
    expect(masked).toBe(true);
  });
});

describe("`cap`", () => {
  it.each(["a", "é", "€", "☕", "😀", "\ud800"])("cuts at the byte limit whatever the width of %o", (character) => {
    for (let length = 0; length <= 8; length += 1) {
      const text = character.repeat(length);
      const fits = Buffer.byteLength(text) <= 12;
      const { text: cut, truncated } = cap(text, 12);
      expect(truncated).toBe(!fits);
      expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(fits ? Buffer.byteLength(text) : 12);
      // A lone surrogate has no UTF-8 bytes of its own, so a cut one is written as U+FFFD.
      expect(cut.replace(/\uFFFD/g, "")).toBe(text.slice(0, cut.replace(/\uFFFD/g, "").length));
    }
  });
});
