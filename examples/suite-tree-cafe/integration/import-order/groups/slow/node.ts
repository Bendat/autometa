import { root } from "../../suite";

// The group's steps take a while to load: this top-level await is what a slow step file looks like. The feature imported
// first must still be declared and run first, even though the feature imported after it is ready sooner.
await new Promise((resolve) => setTimeout(resolve, 300));

export const slow = root.group("slow", {});
export const { Given } = slow;
