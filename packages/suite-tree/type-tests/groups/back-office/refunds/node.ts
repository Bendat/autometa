// src/groups/back-office/refunds/node.ts   (imported as "#groups/back-office/refunds")
import { defineMatcher, defineParameterType, response, slot } from '@autometa/suite-tree';
import type { RefundJob, CreateJobResponse } from '../../../support';
import { backOffice } from '../node';

export const jobState = defineParameterType({
  name: 'jobState', regexp: /done|failed/, transformer: (s) => s as 'done' | 'failed',
});
export const toBeSettled = defineMatcher({
  check: (actual: RefundJob) => ({ pass: actual.state === 'done' || actual.state === 'failed' }),
});

export const refundModule = backOffice.module('refunds', {
  state: {
    createJob: response<CreateJobResponse>('Create Refund'),
    terminalJob: slot<RefundJob>(),
  },
  parameterTypes: [jobState],
  assertions: { matchers: { toBeSettled } },
});
export const { Given, When, Then, Before, After, current, state } = refundModule;
