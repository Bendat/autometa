// The hooks that run once per run or per worker, and where each runs (D-99: what a process hook may read is the scope it runs in).
// The executor runs them, and the declaration reads their text for the narrower fixtures they name.

/** Each process-level hook: the scope it runs in (`level`) and whether it runs before or after the run or worker. */
export const PROCESS_HOOKS: Readonly<Record<string, { readonly level: "run" | "worker"; readonly when: "before" | "after" }>> = {
  BeforeRun: { level: "run", when: "before" },
  BeforeAll: { level: "worker", when: "before" },
  AfterAll: { level: "worker", when: "after" },
  AfterRun: { level: "run", when: "after" },
};
