// src/groups/admin-api/steps.ts: a step file for the group. It imports its node by alias (E6), and the world is the group's.
import { Given, When } from '#groups/admin-api';

Given('the target environment is {string}', (name, { state }) => {
  state.targetEnvironment = name;
});
When('I ask the admin API for its version', async ({ http, env }) => {
  const res = await http.get(`${env.ADMIN_API_URL}/version`);
  if (res.status !== 200) throw new Error('unexpected');
});
