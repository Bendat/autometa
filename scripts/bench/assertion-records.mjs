/**
 * What an assertion costs, with and without its record. Not run by CI. Build the packages first, then:
 *
 *   node scripts/bench/assertion-records.mjs [iterations]
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(join(root, "packages/cli/package.json"));
// Source maps as the cli has them.
require("source-map-support/register.js");

const load = (name) => import(pathToFileURL(join(root, "packages", name, "dist/index.js")).href);
const { ensure } = await load("assertions");
const { createAttachmentScope, runInStepScope } = await load("executor");
const { registerTestListener } = await load("events");
let sample;
registerTestListener({ onAttachment: ({ event }) => { sample = event.body; } });

const out = mkdtempSync(join(tmpdir(), "assertion-bench-"));
const compiled = join(out, "steps.cjs");
await require("esbuild").build({
  entryPoints: [fileURLToPath(new URL("assertion-records.steps.ts", import.meta.url))],
  outfile: compiled,
  bundle: true,
  platform: "node",
  format: "cjs",
  sourcemap: "inline",
});
const { cases } = require(compiled);

const step = async (run) => {
  const scope = createAttachmentScope({ pickle: { feature: {}, scenario: {} }, step: { id: "s" } });
  await runInStepScope(() => scope.run(run));
};

// The source map is at work when the record names the .ts file.
await step(() => cases["toBe(200), passing"](ensure, 1));
console.log(`a record's source: ${JSON.parse(sample).source}`);

const total = Number(process.argv[2] ?? 3000);
const modes = {
  // Every passing assertion is listed: 100 to a step, under the row limit.
  listed: async (run) => {
    for (let done = 0; done < total; done += 100) {
      await step(() => run(ensure, 100));
    }
  },
  // A hot loop in one step: past the 200th row, passes are only counted.
  "one step": (run) => step(() => run(ensure, total)),
  off: async (run) => run(ensure, total),
};

console.log(`node ${process.version}, ${total} iterations, microseconds per assertion (best of 3)`);
console.log(["case".padEnd(26), ...Object.keys(modes).map((mode) => mode.padStart(10))].join(""));
for (const [name, run] of Object.entries(cases)) {
  const cells = [];
  for (const mode of Object.values(modes)) {
    let best = Infinity;
    await mode(run);
    for (let round = 0; round < 3; round += 1) {
      const started = process.hrtime.bigint();
      await mode(run);
      best = Math.min(best, Number(process.hrtime.bigint() - started) / 1000 / total);
    }
    cells.push(best.toFixed(2).padStart(10));
  }
  console.log([name.padEnd(26), ...cells].join(""));
}
rmSync(out, { recursive: true, force: true });
