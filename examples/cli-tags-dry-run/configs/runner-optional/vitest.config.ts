// A Vitest config the run must never load: the config names no host, so Vitest does not start.
// If it did, loading this file would fail the run.
throw new Error("Vitest started, though the config names no runner");
