import { slot } from "@autometa/autometa";
import { root } from "../../suite";

/**
 * The `api` group: a folder of its own under `src/groups`, declared in `modules.groups` of the config. It inherits the
 * root's steps, hooks and fixtures; its own steps and hooks are in `api.steps.ts`.
 */
export const api = root.group("api", {
  state: { apiSeen: slot<boolean>() },
});
export const { Given, Then, Before } = api;
