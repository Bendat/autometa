// src/groups/admin-api/node.ts   (imported as "#groups/admin-api")
import { slot } from '@autometa/suite-tree';
import { root, rootEnv } from '../../suite';
import { ContractRepairController, e } from '../../support';

// What `autometa sync` would generate for a config-first node, or a code-first file (env-module-aware 3.3):
export const adminApiEnv = rootEnv.extend((parent) => ({
  ADMIN_API_URL: e.url().default('http://localhost:3005'),
  GATEWAY_API_KEY: parent.GATEWAY_API_KEY.required(),
}));

export const adminApi = root.group('admin-api', {
  env: adminApiEnv,
  state: { targetEnvironment: slot<string>() },
  fixtures({ override }) {
    return {
      http: override(({ http, env }) => http.with({ baseUrl: env.ADMIN_API_URL })),   // D-30's example
      contractRepair: ({ http, env }) => new ContractRepairController(http, env),
    };
  },
});
export const { Given, When, Then, Before, After, BeforeAll, current } = adminApi;
