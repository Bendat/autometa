// src/groups/public-api/steps.ts: a step file for the sibling group. Its world is root + public-api, nothing from admin-api.
import { Given, When, Then } from '#groups/public-api';

When('I search the catalogue for {string}', async (text, { app, state }) => {
  state.lastSearch = await app.catalogue.search(text);
});
Then('I see {int} results', (count, { state, ensure }) => {
  ensure(state.lastSearch.length).toBe(count);
});
Given('the API runs in {string}', (_mode, { env }) => {
  // MODE was narrowed by this group: 'local' is gone from its type
  // @ts-expect-error  'local' is not a possible MODE in public-api
  if (env.MODE === 'local') throw new Error('unreachable');
});
// @ts-expect-error  this node has no contractRepair: it belongs to admin-api
When('I create a job', ({ app }) => app.contractRepair);
// @ts-expect-error  nor the admin group's state
When('I read a target', ({ state }) => state.targetEnvironment);
