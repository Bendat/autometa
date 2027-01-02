import { slot } from "@autometa/autometa";

import { root } from "../../suite";

export const bar = root.group("bar", { state: { drink: slot<string>() } });
