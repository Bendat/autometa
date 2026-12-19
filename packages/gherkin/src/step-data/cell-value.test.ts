import { describe, expect, it } from "vitest";

import { absent, isAbsent, isNullMarker, nullMarker, parseJsonCell, plainValue, readJsonCell, readMarker } from "../index";

const value = (cell: string): unknown => {
  const result = readJsonCell(cell);
  if (!result.ok) {
    throw new Error(`expected ${JSON.stringify(cell)} to read, but: ${result.reason}`);
  }
  return result.value;
};

describe("absent", () => {
  it("is one frozen value that isAbsent recognises, and nothing else", () => {
    expect(Object.isFrozen(absent)).toBe(true);
    expect(isAbsent(absent)).toBe(true);
    for (const other of [undefined, null, 0, "", "absent", {}, [], Symbol("absent")]) {
      expect(isAbsent(other)).toBe(false);
    }
  });

  it("never turns into a key if it leaks into JSON", () => {
    expect(JSON.stringify({ a: 1, b: absent })).toBe('{"a":1}');
  });
});

describe("readJsonCell: a cell is, in this order", () => {
  it("#null is null and #notpresent is absent", () => {
    expect(value("#null")).toBeNull();
    expect(value("#notpresent")).toBe(absent);
  });

  it("\\#null and \\#notpresent are the text", () => {
    expect(value("\\#null")).toBe("#null");
    expect(value("\\#notpresent")).toBe("#notpresent");
  });

  it("any other text that starts with # is left as it is", () => {
    expect(value("#fff")).toBe("#fff");
    expect(value("#nullable")).toBe("#nullable");
  });

  it("reads a JSON number, true, false, a quoted string, an object and an array", () => {
    expect(value("200")).toBe(200);
    expect(value("-1.5")).toBe(-1.5);
    expect(value("2e3")).toBe(2000);
    expect(value("true")).toBe(true);
    expect(value("false")).toBe(false);
    expect(value('"200"')).toBe("200");
    expect(value('"two words"')).toBe("two words");
    expect(value('{"decaf":true}')).toEqual({ decaf: true });
    expect(value("[1, 2, 3]")).toEqual([1, 2, 3]);
  });

  it("reads anything else as the text as written", () => {
    expect(value("Flat White")).toBe("Flat White");
    expect(value("")).toBe("");
    expect(value("null")).toBe("null");
    expect(value("True")).toBe("True");
    expect(value("yes")).toBe("yes");
    expect(value("007")).toBe("007");
    expect(value("1,5")).toBe("1,5");
    expect(value("2026-12-14")).toBe("2026-12-14");
    expect(value("12oz")).toBe("12oz");
  });

  it("says why an object, an array or a quoted string is not JSON, instead of sending it as text", () => {
    const broken = readJsonCell('{"decaf": tru}');
    expect(broken.ok).toBe(false);
    expect(!broken.ok && broken.reason).toMatch(/JSON/);
    expect(readJsonCell("[1, 2").ok).toBe(false);
    expect(readJsonCell('"a"b"').ok).toBe(false);
  });
});

describe("readMarker: one text, read once", () => {
  it("is a sentinel for exactly #null and #notpresent, and the text itself for every other text", () => {
    expect(readMarker("#null")).toBe(nullMarker);
    expect(readMarker("#notpresent")).toBe(absent);
    for (const text of ["#fff", "#nullable", "# null", " #null", "x #null y", "", "null"]) {
      expect(readMarker(text)).toBe(text);
    }
  });

  it("loses one backslash from an escaped marker, and never adds one", () => {
    expect(readMarker("\\#null")).toBe("#null");
    expect(readMarker("\\#notpresent")).toBe("#notpresent");
    expect(readMarker("\\\\#null")).toBe("\\#null");
    expect(readMarker("\\#fff")).toBe("\\#fff");
  });
});

describe("nullMarker", () => {
  it("is one frozen value that isNullMarker recognises, and nothing else, and it is not absent", () => {
    expect(Object.isFrozen(nullMarker)).toBe(true);
    expect(isNullMarker(nullMarker)).toBe(true);
    expect(isAbsent(nullMarker)).toBe(false);
    expect(isNullMarker(absent)).toBe(false);
    for (const other of [undefined, null, 0, "", "null", {}, [], Symbol("null")]) {
      expect(isNullMarker(other)).toBe(false);
    }
  });

  it("is null if it leaks into JSON", () => {
    expect(JSON.stringify({ a: 1, b: nullMarker })).toBe('{"a":1,"b":null}');
  });
});

describe("parseJsonCell: markers are values of their own, never text", () => {
  const parsed = (cell: string): unknown => {
    const result = parseJsonCell(cell);
    if (!result.ok) throw new Error(result.reason);
    return result.value;
  };

  it("a bare marker is a sentinel, and an escaped one is the text, one level less", () => {
    expect(parsed("#null")).toBe(nullMarker);
    expect(parsed("#notpresent")).toBe(absent);
    expect(parsed("\\#null")).toBe("#null");
    expect(parsed("\\\\#null")).toBe("\\#null");
  });

  it("a quoted string is the text, whatever it says, and is never backslash-escaped", () => {
    for (const text of ["#null", "#notpresent", "\\#null", "\\#notpresent", "\\\\#null", "a"]) {
      expect(parsed(JSON.stringify(text))).toBe(text);
    }
  });

  it("markers inside an object or an array are sentinels, an escaped one is the text", () => {
    const object = parsed('{"a":"#null","b":"#notpresent","c":"\\\\#null","d":["#notpresent","#null"]}') as Record<string, unknown>;
    expect(object["a"]).toBe(nullMarker);
    expect(object["b"]).toBe(absent);
    expect(object["c"]).toBe("#null");
    expect(object["d"]).toEqual([absent, nullMarker]);
  });

  it("reads everything else as readJsonCell does", () => {
    expect(parsed("200")).toBe(200);
    expect(parsed("latte")).toBe("latte");
    expect(parsed("#fff")).toBe("#fff");
    expect(parseJsonCell("{bad").ok).toBe(false);
  });

  it("refuses a cell that opens a double quote and never closes it, so the typo is not sent as text", () => {
    expect(parseJsonCell('"unfinished').ok).toBe(false);
    expect(parseJsonCell('"').ok).toBe(false);
    expect(readJsonCell('"unfinished').ok).toBe(false);
    expect(parsed('"finished"')).toBe("finished");
    expect(parsed('a "quoted" word')).toBe('a "quoted" word');
  });
});

describe("plainValue: what code is handed", () => {
  it("maps nullMarker to null and drops absent from objects and arrays, however deep, and nothing else", () => {
    expect(plainValue({ a: nullMarker, b: absent, c: [absent, nullMarker, "#null", 1], d: { e: absent, f: "#notpresent" } })).toEqual({
      a: null,
      c: [null, "#null", 1],
      d: { f: "#notpresent" },
    });
  });

  it("maps a whole nullMarker to null and a whole absent to undefined", () => {
    expect(plainValue(nullMarker)).toBeNull();
    expect(plainValue(absent)).toBeUndefined();
    expect(plainValue("#null")).toBe("#null");
    expect(plainValue(7)).toBe(7);
  });

  it("returns the very same object when it holds no marker, and a copy when it does", () => {
    const plain = { a: 1, b: ["x", { c: "#null" }] };
    expect(plainValue(plain)).toBe(plain);
    expect(plainValue({ a: nullMarker })).not.toBe(plain);
    expect((plainValue({ inner: plain }) as { inner: unknown }).inner).toBe(plain);
  });

  it("does not change what it was given", () => {
    const given = { a: nullMarker, b: [absent] };
    plainValue(given);
    expect(given).toEqual({ a: nullMarker, b: [absent] });
  });
});

describe("arrays with holes", () => {
  const sparse = (): unknown[] => {
    const items: unknown[] = [];
    items[1] = "b";
    return items;
  };

  it("keep a hole as a hole, and drop only the elements that are absent", () => {
    const dropped = plainValue(sparse()) as unknown[];
    expect(dropped).toHaveLength(2);
    expect(0 in dropped).toBe(false);
    expect(dropped[1]).toBe("b");

    const mixed: unknown[] = [];
    mixed[0] = absent;
    mixed[2] = "c";
    const without = plainValue(mixed) as unknown[];
    expect(without).toHaveLength(2);
    expect(0 in without).toBe(false);
    expect(without[1]).toBe("c");
  });
});

describe("readJsonCell: the plain reading of the same cell", () => {
  it("is parseJsonCell through plainValue, except that a cell that is absent as a whole comes back as absent", () => {
    expect(value("#null")).toBeNull();
    expect(value("#notpresent")).toBe(absent);
    expect(value('{"a":"#null","b":"#notpresent","c":[1,"#notpresent"]}')).toEqual({ a: null, c: [1] });
    expect(value('"#null"')).toBe("#null");
    expect(value("\\\\#null")).toBe("\\#null");
  });

  it("a quoted string whose value starts with a backslash arrives unchanged", () => {
    for (const text of ["#null", "#notpresent", "\\#null", "\\#notpresent", "\\\\#null"]) {
      expect(value(JSON.stringify(text))).toBe(text);
    }
  });
});
