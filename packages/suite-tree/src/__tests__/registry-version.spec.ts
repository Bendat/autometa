import { sharedState } from "@autometa/errors";
import { afterEach, describe, expect, it } from "vitest";

import { getRegistry, resetRegistry } from "../registry";

/**
 * Version 2 of the registry: a provider's node (`provide`) carries the fixtures its deps resolved to, which a copy of version 1 does
 * not read (it finds a fixture's deps from the text of its factory, and so does not prepare a provider's). A process that holds both
 * copies is told so (AM1021) instead of failing a scenario with a dep that was never built.
 */
const refusal = (run: () => unknown): { code?: string; message: string } => {
  try {
    run();
  } catch (error) {
    return error as { code?: string; message: string };
  }
  throw new Error("expected AM1021");
};

afterEach(() => resetRegistry());

describe("the registry's shared-state version", () => {
  it("is 2, and a copy that expects version 1 is refused with AM1021", () => {
    const registry = getRegistry();
    expect(sharedState("@autometa/suite-tree/registry", 2, "@autometa/suite-tree").read()).toBe(registry);
    const error = refusal(() => sharedState("@autometa/suite-tree/registry", 1, "@autometa/project").read());
    expect(error.code).toBe("AM1021");
    expect(error.message).toContain("@autometa/suite-tree keeps version 2 of it and @autometa/project expects version 1");
  });
});
