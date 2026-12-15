import { describe, expect, it } from "vitest";

import { absent, dropAbsent, isAbsent, readJsonCell, resolveMarkers } from "../index";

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
    expect(value('"unclosed')).toBe('"unclosed');
  });

  it("says why an object, an array or a quoted string is not JSON, instead of sending it as text", () => {
    const broken = readJsonCell('{"decaf": tru}');
    expect(broken.ok).toBe(false);
    expect(!broken.ok && broken.reason).toMatch(/JSON/);
    expect(readJsonCell("[1, 2").ok).toBe(false);
    expect(readJsonCell('"a"b"').ok).toBe(false);
  });
});

describe("resolveMarkers and dropAbsent", () => {
  it("read a whole-value marker at any depth, and leave every other text alone", () => {
    expect(resolveMarkers({ a: "#null", b: "#notpresent", c: ["#notpresent", "\\#null", "#fff", 1] })).toEqual({
      a: null,
      c: ["#null", "#fff", 1],
    });
    expect(resolveMarkers("#notpresent")).toBe(absent);
    expect(resolveMarkers("x #null y")).toBe("x #null y");
  });

  it("do not change what they are given", () => {
    const given = { a: "#null", b: [absent] };
    resolveMarkers(given);
    dropAbsent(given);
    expect(given).toEqual({ a: "#null", b: [absent] });
  });

  it("dropAbsent removes only absent, from objects and arrays", () => {
    expect(dropAbsent({ a: absent, b: null, c: [absent, undefined, "#null"], d: { e: absent } })).toEqual({
      b: null,
      c: [undefined, "#null"],
      d: {},
    });
  });
});

describe("a cell that is an object or an array", () => {
  it("reads markers inside it the same way, and a quoted string is text even when it is a marker", () => {
    expect(value('{"a":"#null","b":"#notpresent","c":[1,"#notpresent"]}')).toEqual({ a: null, c: [1] });
    expect(value('"#null"')).toBe("#null");
  });
});

describe("readJsonCell leaving the markers to a later pass", () => {
  const left = (cell: string): unknown => {
    const result = readJsonCell(cell, { markers: "leave" });
    if (!result.ok) throw new Error(result.reason);
    return result.value;
  };

  it("keeps a marker as written, so the one pass that reads markers reads it once", () => {
    expect(left("#null")).toBe("#null");
    expect(left("#notpresent")).toBe("#notpresent");
    expect(left("\\#null")).toBe("\\#null");
    expect(left('{"literal":"\\\\#null","gone":"#notpresent"}')).toEqual({ literal: "\\#null", gone: "#notpresent" });
    expect(resolveMarkers(left('{"literal":"\\\\#null","gone":"#notpresent"}'))).toEqual({ literal: "#null" });
  });

  it("keeps a quoted marker the text it is, and reads the rest as before", () => {
    expect(resolveMarkers(left('"#null"'))).toBe("#null");
    expect(resolveMarkers(left('"#notpresent"'))).toBe("#notpresent");
    expect(left("200")).toBe(200);
    expect(left("latte")).toBe("latte");
    expect(readJsonCell("{bad", { markers: "leave" }).ok).toBe(false);
  });
});

describe("resolveMarkers keeping absent", () => {
  it("leaves absent in place for a merge to carry, and reads the other markers", () => {
    const resolved = resolveMarkers({ a: "#notpresent", b: ["#notpresent", "#null"] }, { keepAbsent: true }) as Record<string, unknown>;
    expect(resolved["a"]).toBe(absent);
    expect(resolved["b"]).toEqual([absent, null]);
    expect(dropAbsent(resolved)).toEqual({ b: [null] });
  });
});

describe("arrays with holes", () => {
  const sparse = (): unknown[] => {
    const items: unknown[] = [];
    items[1] = "b";
    return items;
  };

  it("keep a hole as a hole, and drop only the elements that are absent", () => {
    const dropped = dropAbsent(sparse()) as unknown[];
    expect(dropped).toHaveLength(2);
    expect(0 in dropped).toBe(false);
    expect(dropped[1]).toBe("b");
    expect(JSON.stringify(dropped)).toBe('[null,"b"]');

    const mixed: unknown[] = [];
    mixed[0] = absent;
    mixed[2] = "c";
    const without = dropAbsent(mixed) as unknown[];
    expect(without).toHaveLength(2);
    expect(0 in without).toBe(false);
    expect(without[1]).toBe("c");
  });

  it("resolveMarkers keeps them too, with and without keepAbsent", () => {
    const items = sparse();
    items[2] = "#notpresent";
    const resolved = resolveMarkers(items) as unknown[];
    expect(resolved).toHaveLength(2);
    expect(0 in resolved).toBe(false);
    expect(resolved[1]).toBe("b");
    const kept = resolveMarkers(items, { keepAbsent: true }) as unknown[];
    expect(kept).toHaveLength(3);
    expect(0 in kept).toBe(false);
    expect(kept[2]).toBe(absent);
  });
});

describe("a backslash before a marker is one level of escape", () => {
  it("\\\\#null is the text \\#null, in a nested string", () => {
    expect(resolveMarkers({ a: "\\#null", b: "\\\\#null", c: "\\\\#notpresent" })).toEqual({
      a: "#null",
      b: "\\#null",
      c: "\\#notpresent",
    });
  });

  it("a bare cell reads the same in both modes", () => {
    for (const cell of ["#null", "#notpresent", "\\#null", "\\\\#null", "\\\\#notpresent"]) {
      const read = readJsonCell(cell);
      const left = readJsonCell(cell, { markers: "leave" });
      expect(left.ok && resolveMarkers(left.value)).toEqual(read.ok && read.value);
    }
    expect(value("\\\\#null")).toBe("\\#null");
  });

  it("a quoted string whose value starts with a backslash arrives unchanged after the one later pass", () => {
    for (const text of ["#null", "#notpresent", "\\#null", "\\#notpresent", "\\\\#null"]) {
      const quoted = JSON.stringify(text);
      const left = readJsonCell(quoted, { markers: "leave" });
      expect(left.ok && resolveMarkers(left.value)).toBe(text);
      const read = readJsonCell(quoted);
      expect(read.ok && read.value).toBe(text);
    }
  });
});
