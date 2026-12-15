// src/groups/back-office/steps.ts: a step file for the group. It imports its node by alias (E6), and the world is the group's.
import { Given, When } from '#groups/back-office';

Given('the target environment is {string}', (name, { state }) => {
  state.targetEnvironment = name;
});
When('I ask the back-office API for its version', async ({ http, env }) => {
  const res = await http.get(`${env.BACK_OFFICE_URL}/version`);
  if (res.status !== 200) throw new Error('unexpected');
});
