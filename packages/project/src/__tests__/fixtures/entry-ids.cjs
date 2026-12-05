/* A stand-in for a worker process: places each feature it is given (the last one is reported) and prints
 * the ids its plan carries, next to the ids the builder gave the same definitions in this process. */
const { resolve } = require("node:path");
const jiti = require("jiti");

const [, , dir, ...features] = process.argv;
const { featureEntry } = jiti(__filename, { interopDefault: true, cache: false })(
  resolve(__dirname, "..", "..", "runtime", "index.ts")
);

(async () => {
  let entry;
  for (const feature of features) {
    const loader = jiti(dir, { interopDefault: true, cache: false });
    entry = await featureEntry(feature, (file) => loader(file), { cwd: dir, env: {} });
  }
  const raw = entry.environment.getPlan();
  process.stdout.write(
    JSON.stringify({
      steps: entry.visibleSteps.map((step) => [String(step.expression), step.id]),
      hooks: Array.from(entry.plan.hooksById.values()).map((hook) => [hook.type, hook.id]),
      builderStepIds: Array.from(raw.stepsById.keys()),
      builderHookIds: Array.from(raw.hooksById.keys()),
    })
  );
})().catch((error) => {
  process.stderr.write(String(error && error.stack ? error.stack : error));
  process.exit(1);
});
