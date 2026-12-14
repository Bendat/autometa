// src/groups/back-office/node.ts   (imported as "#groups/back-office")
import { slot } from '@autometa/suite-tree';
import { root, rootEnv } from '../../suite';
import { RefundsController, e } from '../../support';

// What `autometa sync` would generate for a config-first node, or a code-first file (env-module-aware 3.3):
export const backOfficeEnv = rootEnv.extend((parent) => ({
  BACK_OFFICE_URL: e.url().default('http://localhost:3005'),
  GATEWAY_API_KEY: parent.GATEWAY_API_KEY.required(),
}));

export const backOffice = root.group('back-office', {
  env: backOfficeEnv,
  state: { targetEnvironment: slot<string>() },
  fixtures({ override }) {
    return {
      http: override(({ http, env }) => http.with({ baseUrl: env.BACK_OFFICE_URL })),   // D-30's example
      refunds: ({ http, env }) => new RefundsController(http, env),
    };
  },
});
export const { Given, When, Then, Before, After, BeforeAll, current } = backOffice;
