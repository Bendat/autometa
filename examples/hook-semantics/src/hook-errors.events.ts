import { registerTestListener } from "@autometa/autometa/events";

import { record } from "./journal";

// When several After hooks fail, the runner shows one combined error
// ("Multiple errors occurred while running teardown hooks") and the individual
// errors sit on its `cause`. Every hook failure is also emitted as an error
// event while the hooks run, so a listener like this one (registered through
// `events` in autometa.config.ts) sees each failure on its own.
registerTestListener({
  onError({ event }) {
    if (event.phase !== "hook") {
      return;
    }
    const message = event.error instanceof Error ? event.error.message : String(event.error);
    record(event.scenario?.name ?? "unknown", `error event: ${message}`);
  },
});
