// src/groups/admin-api/contract-repair/steps.ts: a step file for the module. The world holds root + group + module.
import { Given, When, Then, Before } from '#groups/admin-api/contract-repair';

When('I create a contract repair job with batchSize {int}', async (batchSize, { app, state }) => {
  state.createJob = await app.contractRepair.create({ environment: state.targetEnvironment, batchSize });
});

// cucumber-js style: `this` is the same world
When('I create a contract repair job with batchSize {int} the old way', async function (batchSize) {
  this.state.createJob = await this.app.contractRepair.create({ environment: this.state.targetEnvironment, batchSize });
});

Then('the job eventually completes', async ({ app, state, ensure }) => {
  if (state.createJob.status !== 202) throw new Error('not accepted');
  state.terminalJob = await app.contractRepair.waitUntilDone(state.createJob.data.jobId);
  ensure(state.terminalJob).toBeSettled();          // the module's own matcher
});

Then('the job ends {jobState}', (expected, { state, ensure }) => {   // a parameter type declared on this module
  ensure(state.terminalJob.state).toBe(expected);
});

Then('my request returned {statusCode}', (code, { state, ensure }) => {   // a parameter type declared on the root
  ensure(state.createJob.status).toEqual(code);
});

Given('the run started at an ISO date', ({ app, ensure }) => {
  ensure(app.clock.now().toISOString()).toBeISODate();   // the root's matcher, still typed here
});

Before(({ state, scenario, log }) => { log(`starting ${scenario.name}`); void state; });
