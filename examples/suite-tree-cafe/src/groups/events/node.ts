import { root } from "../../suite";
import { deliverySteps } from "../../packs/delivery-steps";

/** The `events` group: what reaches the cafe as messages. Its steps are all mapped, in `packs/delivery-steps.ts`. */
export const events = root.group("events", { use: [deliverySteps] });
