import { appendFileSync } from "node:fs";

import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given } = root;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Notes when a feature file's step begins and ends, and in which process. The integration test names the file in CAFE_SERIAL_TRACE. */
const note = (line: string): void => {
  const file = process.env.CAFE_SERIAL_TRACE;
  if (file) {
    appendFileSync(file, `${line}:${process.pid}\n`);
  }
};

for (const name of ["espresso", "latte", "cortado", "closing", "counting"]) {
  Given(`the ${name} file runs`, async () => {
    note(`begin:${name}`);
    // Long enough for a file that is not held back to overlap another one on a second worker.
    await pause(200);
    note(`finish:${name}`);
  });
}
