/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variable it hands to the process it starts */
import { defineSuite, ensure } from "@autometa/autometa";

export const root = defineSuite({});

const orderStatus = async (): Promise<string> => "open";

// The await is forgotten on purpose. The check would fail, so a run that passes has hidden it.
const forgetful = (): void => {
  void ensure(orderStatus()).resolves.toBe("paid");
};

const hook = process.env.FORGETFUL_HOOK as "Before" | undefined;
if (hook) {
  root[hook]({ name: "check the order" }, forgetful);
}

root.Given("an order is placed", () => undefined);
root.Then("the order is open", () => undefined);
