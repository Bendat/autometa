// src/groups/admin-api/contract-repair/node.ts   (imported as "#groups/admin-api/contract-repair")
import { defineMatcher, defineParameterType, response, slot } from '@autometa/suite-tree';
import type { ContractRepairJob, CreateJobResponse } from '../../../support';
import { adminApi } from '../node';

export const jobState = defineParameterType({
  name: 'jobState', regexp: /done|failed/, transformer: (s) => s as 'done' | 'failed',
});
export const toBeSettled = defineMatcher({
  check: (actual: ContractRepairJob) => ({ pass: actual.state === 'done' || actual.state === 'failed' }),
});

export const contractRepairModule = adminApi.module('contract-repair', {
  state: {
    createJob: response<CreateJobResponse>('Create Contract Repair'),
    terminalJob: slot<ContractRepairJob>(),
  },
  parameterTypes: [jobState],
  assertions: { matchers: { toBeSettled } },
});
export const { Given, When, Then, Before, After, current, state } = contractRepairModule;
