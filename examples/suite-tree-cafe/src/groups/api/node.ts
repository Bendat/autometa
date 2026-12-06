import { root } from "../../suite";

/** The `api` group: a folder of its own under `src/groups`, declared in `modules.groups` of the config. */
export const api = root.group("api", {});
export const { Given, Then, Before } = api;
