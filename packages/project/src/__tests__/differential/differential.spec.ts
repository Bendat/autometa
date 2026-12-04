import { resolve as resolvePath } from "node:path";

import { runDifferential } from "./differential.shared";

runDifferential(resolvePath("/work/project"), process.platform);
