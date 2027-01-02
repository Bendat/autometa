import { beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineMatcher, defineParameterType, defineStepPack, defineSuite, fixture, getRegistry, override, packageFixture, resetRegistry } from "../index";
import { nearestKey } from "../unknown-keys";
import { joinList, nearestKey as internalNearestKey } from "../internal";

/**
 * A key that an options object or a definition does not have is refused (AM2502, D-104), where the call is made, with
 * the nearest known key and the keys the call takes. Before, it was ignored: `{ timout: 5000 }` ran the step with no limit.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const KINDS = ["Before", "After", "BeforeStep", "AfterStep", "BeforeFeature", "AfterFeature", "BeforeRule", "AfterRule", "BeforeAll", "AfterAll", "BeforeRun", "AfterRun"] as const;

const failure = (run: () => unknown): SuiteTreeError => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(SuiteTreeError);
    return error as SuiteTreeError;
  }
  throw new Error("expected the call to throw");
};

const STEP_KEYS = "The options are timeout, table, transpose, docString and perf.";
const HOOK_KEYS = "The options are name, tags, order and timeout.";

beforeEach(() => resetRegistry());

describe("nearestKey", () => {
  it.each([
    ["timout", ["timeout", "table", "transpose", "docString"], "timeout"],
    ["timeOut", ["timeout", "table"], "timeout"],
    ["docstring", ["timeout", "table", "transpose", "docString"], "docString"],
    ["tag", ["name", "tags", "order", "timeout"], "tags"],
    ["tables", ["timeout", "table", "transpose", "docString"], "table"],
    ["scop", ["scope"], "scope"],
    ["nam", ["name", "tags", "order", "timeout"], "name"],
    ["fixures", ["fixtures", "env", "state"], "fixtures"],
    ["transform", ["name", "regexp", "transformer"], "transformer"],
  ])("finds %s among its neighbours: %s", (key, known, near) => {
    expect(nearestKey(key, known)).toBe(near);
  });

  it.each([
    ["name", ["timeout", "table", "transpose", "docString"]],
    ["order", ["timeout", "table", "transpose", "docString"]],
    ["table", ["name", "tags", "order", "timeout"]],
    ["time", ["name", "tags", "order", "timeout"]],
    ["retries", ["name", "tags", "order", "timeout"]],
    ["lazy", ["scope"]],
    ["useForSnippets", ["name", "regexp", "transformer"]],
  ])("finds nothing near %s", (key, known) => {
    expect(nearestKey(key, known)).toBeUndefined();
  });
});

describe("a step's options", () => {
  it("refuses a key the step does not have, on the root and on a group, and registers nothing", () => {
    const root = defineSuite();
    const shop = root.group("shop");
    const message = (node: string) => `Given("a slow cup") on "${node}": unknown option "timout" (did you mean "timeout"?). ${STEP_KEYS}`;
    const onRoot = failure(() => root.Given("a slow cup", { timout: 5000 } as never, () => undefined));
    expect(onRoot.code).toBe("AM2502");
    expect(onRoot.message).toContain(message("root"));
    const onGroup = failure(() => shop.Given("a slow cup", { timout: 5000 } as never, () => undefined));
    expect(onGroup.code).toBe("AM2502");
    expect(onGroup.message).toContain(message("shop"));
    expect(getRegistry().registrations).toEqual([]);
  });

  it("refuses a perf option other than \"setup\": every step is timed unless it says it is set-up (D-201)", () => {
    const root = defineSuite();
    const error = failure(() => root.Given("a slow cup", { perf: "timed" } as never, () => undefined));
    expect(error.message).toContain(
      `Given("a slow cup") on "root": perf takes "setup" (a step a load runs but does not time), not "timed".`
    );
    expect(getRegistry().registrations).toEqual([]);
  });

  it("lists every unknown key in the order written, with a hint for a hook's option", () => {
    const error = failure(() => defineSuite().Given("a slow cup", { timeOut: 1, name: "x" } as never, () => undefined));
    expect(error.message).toContain(
      `unknown options "timeOut" (did you mean "timeout"?) and "name" (a step's text is its name). ${STEP_KEYS}`
    );
  });

  it("keeps its own message for tags, which is checked first", () => {
    const error = failure(() => defineSuite().Given("a slow cup", { tags: "@a", timout: 1 } as never, () => undefined));
    expect(error.message).toContain("Steps don't take tags");
    expect(error.message).not.toContain("unknown option");
  });

  it("accepts a known key with no value, and no options, and refuses an unknown key with no value", () => {
    const root = defineSuite();
    root.Given("a", { timeout: undefined } as never, () => undefined);
    root.Given("b", {}, () => undefined);
    expect(getRegistry().registrations).toHaveLength(2);
    const error = failure(() => root.Given("c", { timout: undefined } as never, () => undefined));
    expect(error.message).toContain('unknown option "timout"');
    expect(getRegistry().registrations).toHaveLength(2);
  });

  it("refuses the same for a RegExp step", () => {
    const error = failure(() => defineSuite().Given(/a slow cup/, { timout: 5000 } as never, () => undefined));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain('unknown option "timout" (did you mean "timeout"?)');
    expect(getRegistry().registrations).toEqual([]);
  });

  it("refuses the same in a step pack, and names the pack", () => {
    const error = failure(() => defineStepPack("cafe", {}, ({ Given }) => Given("a slow cup", { timout: 5000 } as never, () => undefined)));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain(`Given("a slow cup") in the step pack "cafe": unknown option "timout" (did you mean "timeout"?). ${STEP_KEYS}`);
  });
});

describe("a hook's options", () => {
  describe.each(KINDS)("%s", (kind) => {
    const call = (options: unknown) => failure(() => (defineSuite() as any)[kind](options, () => undefined));

    it("lists every unknown key, with the near miss and the hints", () => {
      const error = call({ tag: "@slow", table: 1, retries: 2 });
      expect(error.code).toBe("AM2502");
      expect(error.message).toContain(
        `${kind}(...) on "root": unknown options "tag" (did you mean "tags"?), "table" (a step's option) and "retries". ${HOOK_KEYS}`
      );
      expect(getRegistry().registrations).toEqual([]);
    });

    it("says how a hook is named when given a description", () => {
      expect(call({ description: "x" }).message).toContain('unknown option "description" (a hook is named with name)');
    });

    it.each([["a number", 7], ["a list", ["@a"]]])("refuses tags that are %s", (_label, tags) => {
      const error = call({ tags });
      expect(error.message).toContain(`${kind}(...) on "root": tags must be a tag expression in a string, such as "@slow and not @wip", not ${typeof tags}.`);
      expect(getRegistry().registrations).toEqual([]);
    });

    it.each([["a string", "first", "string"], ["NaN", Number.NaN, "NaN"], ["Infinity", Infinity, "Infinity"]])("refuses an order that is %s", (_label, order, said) => {
      const error = call({ order });
      expect(error.message).toContain(`${kind}(...) on "root": order must be a number, not ${said}.`);
      expect(getRegistry().registrations).toEqual([]);
    });

    it("accepts every option, kept as written", () => {
      const options = { name: "n", tags: "", order: 0, timeout: "5s" };
      (defineSuite() as any)[kind](options, () => undefined);
      const [hook] = getRegistry().registrations;
      expect(hook?.kind === "hook" && hook.options).toEqual(options);
    });
  });
});

describe.each([
  ["fixture", (options: unknown) => fixture(() => 1, options as never), "fixture(factory, options)", "The only option is scope."],
  ["packageFixture", (options: unknown) => packageFixture(() => 1, options as never), "packageFixture(factory, options)", "The options are scope and assertions."],
  ["override", (options: unknown) => override(() => 1, options as never), "override(factory, options)", "The only option is scope."],
])("%s's options", (_name, make, call, takes) => {
  it("refuses a key beside a good scope", () => {
    const error = failure(() => make({ scope: "feature", lazy: true }));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain(`${call}: unknown option "lazy". ${takes}`);
  });

  it("gives the near miss for a misspelt scope", () => {
    expect(failure(() => make({ scop: "feature" })).message).toContain(`${call}: unknown option "scop" (did you mean "scope"?). ${takes}`);
  });

  it("accepts a scope", () => {
    expect(() => make({ scope: "feature" })).not.toThrow();
  });

  it("keeps its message for a scope that is not one, and for options with none", () => {
    expect(failure(() => make({ scope: "galaxy" })).message).toContain('scope is one of');
    expect(failure(() => make({ scope: "galaxy" })).message).toContain('not "galaxy"');
    expect(failure(() => make({})).message).toContain(`${call}: the options are { scope }, and scope is one of`);
  });
});

describe("packageFixture's options beside assertions", () => {
  it("refuses an unknown key when assertions stand alone", () => {
    const error = failure(() => packageFixture(() => 1, { assertions: { from: "@acme/till" }, lazy: true } as never));
    expect(error.message).toContain('unknown option "lazy". The options are scope and assertions.');
  });
});

describe("fixture and override refuse assertions with their own text", () => {
  it.each([
    ["fixture", () => fixture(() => 1, { scope: "feature", assertions: { from: "x" } } as never)],
    ["override", () => override(() => 1, { scope: "feature", assertions: { from: "x" } } as never)],
  ])("%s does not report them as an unknown key", (_name, run) => {
    const error = failure(run);
    expect(error.message).toContain("only a package fixture brings assertions");
    expect(error.message).not.toContain("unknown option");
  });
});

describe("defineParameterType's keys", () => {
  const good = { name: "drink", regexp: /x/, transformer: String };

  it("names the type and the keys, with the near miss", () => {
    const error = failure(() => defineParameterType({ ...good, useForSnippets: false, transform: String } as never));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain(
      'defineParameterType("drink"): unknown keys "useForSnippets" and "transform" (did you mean "transformer"?). The keys are name, regexp, transformer and resolve.'
    );
  });

  it("gives the near miss for a key beside a good one", () => {
    expect(failure(() => defineParameterType({ ...good, transform: String } as never)).message).toContain(
      'unknown key "transform" (did you mean "transformer"?)'
    );
  });

  it("names nothing when the name is not text", () => {
    expect(failure(() => defineParameterType({ ...good, name: 1, extra: 1 } as never)).message).toContain(
      'defineParameterType: unknown key "extra". The keys are'
    );
  });

  it.each([["undefined", undefined], ["a string", "drink"], ["null", null], ["a list", []]])("needs a definition: %s", (_label, definition) => {
    const error = failure(() => defineParameterType(definition as never));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain("defineParameterType needs a definition: { name, regexp, transformer }.");
  });

  it("accepts the three keys", () => {
    expect(defineParameterType(good).name).toBe("drink");
  });
});

describe("defineMatcher's keys", () => {
  it("says where a message belongs", () => {
    const error = failure(() => defineMatcher({ check: () => ({ pass: true }), message: () => "x" } as never));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain('defineMatcher: unknown key "message" (check returns the message, with its verdict). The keys are check and subject.');
  });

  it("accepts a check", () => {
    expect(defineMatcher({ check: () => ({ pass: true }) }).kind).toBe("matcher");
  });
});

describe("the refusals that existed, with the nearest name", () => {
  it("suggests a slot", () => {
    expect(failure(() => defineSuite({ fixures: {} } as never)).message).toContain('Unknown slot "fixures" in a node\'s declaration. Did you mean "fixtures"? The slots are');
  });

  it("suggests nothing for a key that is not near one", () => {
    expect(failure(() => defineSuite({ hooks: {} } as never)).message).not.toContain("Did you mean");
  });

  it("suggests an assertions key", () => {
    expect(failure(() => defineSuite({ assertions: { matcher: {} } } as never)).message).toContain('Unknown key "matcher" in assertions. Did you mean "matchers"?');
  });

  it("suggests a pack option and a requires key", () => {
    expect(failure(() => defineStepPack("x", { require: {} } as never, () => undefined)).message).toContain('unknown option "require". Did you mean "requires"?');
    expect(failure(() => defineStepPack("x", { requires: { worlds: {} } } as never, () => undefined)).message).toContain('unknown key "worlds" in requires. Did you mean "world"?');
  });
});

describe("the wording the internal seam exports for another package's refusal", () => {
  it("is the same suggestion and the same list the tree itself writes", () => {
    expect(internalNearestKey("suceeds", ["succeeds", "fails"])).toBe("succeeds");
    expect(internalNearestKey("steps", ["succeeds", "fails"])).toBeUndefined();
    expect(joinList(["args", "keyword", "storeAs"])).toBe("args, keyword and storeAs");
    expect(joinList(["table", "fails"])).toBe("table and fails");
    expect(joinList(["only"])).toBe("only");
  });
});
