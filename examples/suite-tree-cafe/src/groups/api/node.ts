import { slot } from "@autometa/suite-tree";
import { root } from "../../suite";

/**
 * The `api` group: a folder of its own under `src/groups`, declared in `modules.groups` of the config. Its `state`
 * slot is seen by every module below it (see `orders`).
 */
export const api = root.group("api", {
  state: { customer: slot<string>() },
});
export const { Given, Then, Before } = api;
