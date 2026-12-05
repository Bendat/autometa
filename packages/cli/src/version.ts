import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version?: string };

/** The installed `@autometa/cli` version. Lives beside `index.ts` so `../package.json` resolves in `src` and in `dist`. */
export const cliVersion: string = version ?? "0.0.0";
