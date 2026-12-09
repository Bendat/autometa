import { record, sleep } from "./journal";
import { After, Given, Then } from "./suite";

// ---------------------------------------------------------------------------
// Async assertions (features/async-assertions.feature)
// ---------------------------------------------------------------------------

type JobStatus = "queued" | "running" | "completed";

interface RepairJob {
  readonly id: string;
  readonly status: JobStatus;
  readonly totals: { readonly chunks: number };
}

/**
 * A stand-in for the repair service: `create` accepts a job, `status` is asked again and
 * again, and answers according to the script the Given step chose.
 */
class RepairService {
  public checks = 0;

  constructor(
    private readonly script: (check: number) => JobStatus | Error,
    private readonly chunks = 4
  ) {}

  public create(): Promise<RepairJob> {
    return Promise.resolve({ id: "job-1", status: "queued", totals: { chunks: this.chunks } });
  }

  public async status(): Promise<RepairJob> {
    this.checks += 1;
    const answer = this.script(this.checks);
    if (answer instanceof Error) {
      throw answer;
    }
    return { id: "job-1", status: answer, totals: { chunks: this.chunks } };
  }
}

// Kept per scenario, keyed by the scenario's name: the steps of one scenario poll the service its Given step made.
const services = new Map<string, RepairService>();

function serviceOf(scenario: string): RepairService {
  const service = services.get(scenario);
  if (!service) {
    throw new Error("No repair service: the scenario has no 'repair job' step.");
  }
  return service;
}

Given("a repair job that completes on status check {int}", (check: number, { scenario }) => {
  services.set(
    scenario.name,
    new RepairService((n) => (n >= check ? "completed" : n === 1 ? "queued" : "running"))
  );
});

Given(
  "a repair job whose first {int} status checks fail and then completes",
  (failures: number, { scenario }) => {
    services.set(
      scenario.name,
      new RepairService((n) =>
        n <= failures ? new Error(`repair service answered 503 (check ${n})`) : "completed"
      )
    );
  }
);

Given("a repair job that stays running", ({ scenario }) => {
  services.set(scenario.name, new RepairService(() => "running"));
});

Given("a repair job whose status checks always fail", ({ scenario }) => {
  services.set(
    scenario.name,
    new RepairService((n) => new Error(`repair service answered 503 (check ${n})`))
  );
});

// Polls the job until it has completed. The producer returns the job, not a response, so
// the matcher compares the job's own fields.
Then(
  "the repair job eventually completes within {int} milliseconds",
  async (timeout: number, { scenario, ensure }) => {
    const service = serviceOf(scenario.name);
    await ensure
      .eventually(() => service.status(), { timeout, interval: 20 })
      .toMatchObject({ status: "completed" });
    record(scenario.name, "step: the job completed");
  }
);

Then("the job needed {int} status checks", (checks: number, { scenario, ensure }) => {
  ensure(serviceOf(scenario.name).checks).toBe(checks);
});

Then("accepting the repair job resolves to a queued job", async ({ scenario, ensure }) => {
  await ensure(serviceOf(scenario.name).create()).resolves.toMatchObject({
    id: "job-1",
    status: "queued",
  });
});

Then("accepting the repair job does not resolve to a completed job", async ({ scenario, ensure }) => {
  await ensure(serviceOf(scenario.name).create()).resolves.not.toMatchObject({
    status: "completed",
  });
});

// Two soft checks, one of them an eventually. Both failures are collected, and the step
// fails at its end listing both.
Then(
  "the repair job is checked softly: it completes within {int} milliseconds and has {int} chunks",
  async (timeout: number, chunks: number, { scenario, ensure }) => {
    const service = serviceOf(scenario.name);
    await ensure.soft
      .eventually(() => service.status(), { timeout, interval: 20, label: "repair job" })
      .toMatchObject({ status: "completed" });
    ensure.soft((await service.status()).totals.chunks, { label: "totals.chunks" }).toBe(chunks);
    record(scenario.name, "step: soft checks reached the end");
  }
);

Then("a rejected status lookup is expected to resolve", async ({ scenario, ensure }) => {
  const lookup = Promise.reject(new Error(`no status for ${serviceOf(scenario.name).checks}`));
  await ensure(lookup, { label: "status lookup" }).resolves.toEqual({ status: "running" });
});

// The await is forgotten on purpose: the step ends without waiting for the check, so it can
// never fail. The runner fails the step with AM5001 instead.
Then("the completion check is written without its await", ({ scenario, ensure }) => {
  const service = serviceOf(scenario.name);
  ensure.eventually(() => service.status(), { timeout: 500, interval: 20 }).toMatchObject({
    status: "completed",
  });
  record(scenario.name, "step: reached the end without waiting");
});

// Had it been awaited, this check would have failed. Forgetting the await hid that.
Then("the queued check is written without its await", ({ scenario, ensure }) => {
  ensure(serviceOf(scenario.name).status()).resolves.toMatchObject({ status: "queued" });
  record(scenario.name, "step: reached the end without waiting");
});

// Awaited, so the failure belongs to the step, and the step decides what to do with it.
Then("a failing check is awaited and its failure is handled by the step", async ({ scenario, ensure }) => {
  const service = serviceOf(scenario.name);
  try {
    await ensure(service.status()).resolves.toMatchObject({ status: "completed" });
  } catch (error) {
    record(scenario.name, `step: handled ${(error as Error).name}`);
    return;
  }
  throw new Error("the check was expected to fail");
});

// The step's own timeout (150ms) fires while the poll (5s budget, 20ms interval) is still
// running. The timeout fails the step, and the step-end finalizers stop the poll.
Then(
  "the repair job is polled for up to 5 seconds inside a step with a 150ms timeout",
  { timeout: 150 },
  async ({ scenario, ensure }) => {
    const service = serviceOf(scenario.name);
    await ensure
      .eventually(() => service.status(), { timeout: "5s", interval: 20 })
      .toMatchObject({ status: "completed" });
  }
);

// Runs after the timed-out step: the job must not be asked again once the step is over.
After({ tags: "@async-assertions and @poll-timeout" }, async ({ scenario }) => {
  const service = serviceOf(scenario.name);
  const checksAtTimeout = service.checks;
  await sleep(150);
  record(scenario.name, `poll stopped: ${service.checks === checksAtTimeout}`);
});
