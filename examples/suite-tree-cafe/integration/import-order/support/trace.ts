import { appendFileSync } from "node:fs";

/** Records the order steps run in. The integration test names the file in IMPORT_ORDER_TRACE. */
export const note = (label: string): void => {
  const file = process.env.IMPORT_ORDER_TRACE;
  if (file) {
    appendFileSync(file, `${label}\n`);
  }
};
