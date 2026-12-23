import { describe, expect, it, vi } from "vitest";

import { createScopes } from "../create-scopes";

const table = { declared: "table" };
const docString = { declared: "docString" };

function stepsOf(register: (scopes: ReturnType<typeof createScopes>) => void) {
  const scopes = createScopes();
  scopes.feature("Feature", () => {
    scopes.scenario("Scenario", () => {
      register(scopes);
    });
  });
  const plan = scopes.plan();
  return [...plan.stepsById.values()];
}

describe("a step's table and doc string declarations", () => {
  it("keeps table, transpose and docString in the step's normalised options", () => {
    const [step] = stepsOf((scopes) => {
      scopes.given("an order", vi.fn(), { table, transpose: true, docString });
    });
    expect(step?.options.table).toBe(table);
    expect(step?.options.transpose).toBe(true);
    expect(step?.options.docString).toBe(docString);
  });

  it("leaves them out when a step does not declare them", () => {
    const [step] = stepsOf((scopes) => {
      scopes.given("an order", vi.fn(), { tags: ["@a"] });
    });
    expect(step?.options).not.toHaveProperty("table");
    expect(step?.options).not.toHaveProperty("transpose");
    expect(step?.options).not.toHaveProperty("docString");
  });

  it("keeps them through tags() and the execution-mode variants", () => {
    const [tagged, skipped] = stepsOf((scopes) => {
      scopes.given.tags("@slow")("tagged", vi.fn(), { table });
      scopes.given.skip("skipped", vi.fn(), { docString });
    });
    expect(tagged?.options).toMatchObject({ tags: ["@slow"], table });
    expect(skipped?.options).toMatchObject({ mode: "skip", docString });
  });
});

describe("a step's perf option", () => {
  it("is kept in the normalised options, through tags(), and left out when not given", () => {
    const [plain, tagged, untimed] = stepsOf((scopes) => {
      scopes.given("the café has espresso in stock", vi.fn(), { perf: "setup" });
      scopes.given.tags("@slow")("a slow cup", vi.fn(), { perf: "setup" });
      scopes.when("I order an espresso", vi.fn());
    });
    expect(plain?.options.perf).toBe("setup");
    expect(tagged?.options.perf).toBe("setup");
    expect(untimed?.options).not.toHaveProperty("perf");
  });
});
