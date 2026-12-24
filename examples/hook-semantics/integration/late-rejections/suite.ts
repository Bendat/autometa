/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});

// LATE picks what goes wrong behind a step's back; BROKEN_HOOK picks a run hook that throws.
const late = process.env.LATE;

const wait = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));

// Nothing awaits or catches what this returns.
const forget = async (what: string): Promise<void> => {
  throw new Error(what);
};

const throwLater = (milliseconds: number): void => {
  setTimeout(() => {
    throw new Error("the till was dropped");
  }, milliseconds);
};

if (late === "module") {
  void forget("the till was never counted");
}
// Each hook by name: their worlds differ (AfterAll's has `unique`, BeforeRun's does not), so one call on
// `root[late]` would be a call on a union of two hook types.
const loseTheReceipt = (): void => {
  void forget(`the receipt was lost in ${late}`);
};
if (late === "BeforeRun") {
  root.BeforeRun({ name: "check the till" }, loseTheReceipt);
}
if (late === "AfterAll") {
  root.AfterAll({ name: "check the till" }, loseTheReceipt);
}

root.Given("an order is placed", async ({ feature }) => {
  if (feature.name !== "Orders") {
    return;
  }
  if (late === "rejection") {
    void forget("the receipt was lost");
  }
  if (late === "value") {
    void Promise.reject("a bare string");
  }
  if (late === "timer") {
    void wait(5).then(() => forget("the receipt was lost"));
    await wait(100);
  }
  if (late === "throw") {
    throwLater(5);
    await wait(100);
  }
  if (late === "hang") {
    throwLater(5);
    // Only the callback that threw could have resolved this.
    await new Promise(() => undefined);
  }
  if (late === "after-summary") {
    void wait(1500).then(() => forget("the receipt was lost"));
  }
});

root.Then("the order is open", () => undefined);

const broken = process.env.BROKEN_HOOK as "BeforeAll" | undefined;
if (broken) {
  const name = process.env.HOOK_NAME;
  root[broken](name ? { name } : {}, () => {
    if (process.env.HOOK_THROWS === "string") {
      throw "the till is jammed";
    }
    throw new Error("the till would not open");
  });
}
