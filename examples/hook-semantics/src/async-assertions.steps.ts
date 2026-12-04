import { record, sleep } from "./journal";
import { AfterScenario, Given, Then, ensure } from "./runner";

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

const services = new Map<string, RepairService>();

function serviceOf(scenario: string): RepairService {
  const service = services.get(scenario);
  if (!service) {
    throw new Error("No repair service: the scenario has no 'repair job' step.");
  }
  return service;
}

Given("a repair job that completes on status check {int}", (check: number, world) => {
  services.set(
    world.scenario,
    new RepairService((n) => (n >= check ? "completed" : n === 1 ? "queued" : "running"))
  );
});

Given(
  "a repair job whose first {int} status checks fail and then completes",
  (failures: number, world) => {
    services.set(
      world.scenario,
      new RepairService((n) =>
        n <= failures ? new Error(`repair service answered 503 (check ${n})`) : "completed"
      )
    );
  }
);

Given("a repair job that stays running", (world) => {
  services.set(world.scenario, new RepairService(() => "running"));
});

Given("a repair job whose status checks always fail", (world) => {
  services.set(
    world.scenario,
    new RepairService((n) => new Error(`repair service answered 503 (check ${n})`))
  );
});

// Polls the job until it has completed. The producer returns the job, not a response, so
// the matcher compares the job's own fields.
Then(
  "the repair job eventually completes within {int} milliseconds",
  async (timeout: number, world) => {
    const service = serviceOf(world.scenario);
    await ensure
      .eventually(() => service.status(), { timeout, interval: 20 })
      .toMatchObject({ status: "completed" });
    record(world.scenario, "step: the job completed");
  }
);

Then("the job needed {int} status checks", (checks: number, world) => {
  ensure(serviceOf(world.scenario).checks).toBe(checks);
});

Then("accepting the repair job resolves to a queued job", async (world) => {
  await ensure(serviceOf(world.scenario).create()).resolves.toMatchObject({
    id: "job-1",
    status: "queued",
  });
});

Then("accepting the repair job does not resolve to a completed job", async (world) => {
  await ensure(serviceOf(world.scenario).create()).resolves.not.toMatchObject({
    status: "completed",
  });
});

// Two soft checks, one of them an eventually. Both failures are collected, and the step
// fails at its end listing both.
Then(
  "the repair job is checked softly: it completes within {int} milliseconds and has {int} chunks",
  async (timeout: number, chunks: number, world) => {
    const service = serviceOf(world.scenario);
    await ensure.soft
      .eventually(() => service.status(), { timeout, interval: 20, label: "repair job" })
      .toMatchObject({ status: "completed" });
    ensure.soft((await service.status()).totals.chunks, { label: "totals.chunks" }).toBe(chunks);
    record(world.scenario, "step: soft checks reached the end");
  }
);

Then("a rejected status lookup is expected to resolve", async (world) => {
  const lookup = Promise.reject(new Error(`no status for ${serviceOf(world.scenario).checks}`));
  await ensure(lookup, { label: "status lookup" }).resolves.toEqual({ status: "running" });
});

// The await is forgotten on purpose: the step ends without waiting for the check, so it can
// never fail. The runner fails the step with AM5001 instead.
Then("the completion check is written without its await", (world) => {
  const service = serviceOf(world.scenario);
  ensure.eventually(() => service.status(), { timeout: 500, interval: 20 }).toMatchObject({
    status: "completed",
  });
  record(world.scenario, "step: reached the end without waiting");
});

// Had it been awaited, this check would have failed. Forgetting the await hid that.
Then("the queued check is written without its await", (world) => {
  ensure(serviceOf(world.scenario).status()).resolves.toMatchObject({ status: "queued" });
  record(world.scenario, "step: reached the end without waiting");
});

// Awaited, so the failure belongs to the step, and the step decides what to do with it.
Then("a failing check is awaited and its failure is handled by the step", async (world) => {
  const service = serviceOf(world.scenario);
  try {
    await ensure(service.status()).resolves.toMatchObject({ status: "completed" });
  } catch (error) {
    record(world.scenario, `step: handled ${(error as Error).name}`);
    return;
  }
  throw new Error("the check was expected to fail");
});

// The step's own timeout (150ms) fires while the poll (5s budget, 20ms interval) is still
// running. The timeout fails the step, and the step-end finalizers stop the poll.
Then(
  "the repair job is polled for up to 5 seconds inside a step with a 150ms timeout",
  async (world) => {
    const service = serviceOf(world.scenario);
    await ensure
      .eventually(() => service.status(), { timeout: "5s", interval: 20 })
      .toMatchObject({ status: "completed" });
  },
  { timeout: "150ms" }
);

// Runs after the timed-out step: the job must not be asked again once the step is over.
AfterScenario(
  "check the poll stopped",
  async ({ world }) => {
    const service = serviceOf(world.scenario);
    const checksAtTimeout = service.checks;
    await sleep(150);
    record(world.scenario, `poll stopped: ${service.checks === checksAtTimeout}`);
  },
  { tags: ["@async-assertions and @poll-timeout"] }
);
