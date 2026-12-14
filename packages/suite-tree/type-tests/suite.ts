// src/suite.ts: the root node (T2). `root` is what groups hang off.
import { defineEnv, defineMatcher, defineParameterType, defineSuite, fixture } from '@autometa/suite-tree';
import { e, httpClient, Clock, connect } from './support';

export const rootEnv = defineEnv({
  API_VERSION: e.string().default('v1'),
  GATEWAY_API_KEY: e.string().secret().optional(),
  MODE: e.enum(['local', 'ci', 'deployed']),
});

export const statusCode = defineParameterType({ name: 'statusCode', regexp: /\d{3}/, transformer: (s) => Number(s) });

export const toBeISODate = defineMatcher({
  check: (actual: string) => ({ pass: !Number.isNaN(Date.parse(actual)) }),
});

export const root = defineSuite({
  env: rootEnv,
  parameterTypes: [statusCode],
  assertions: { matchers: { toBeISODate } },
  fixtures() {
    return {
      http: httpClient(),                                              // a package fixture, top of the world
      clock: fixture(() => new Clock(), { scope: 'worker' }),          // wider than scenario (D-69); a run fixture holds data only (D-155)
      db: fixture(({ env }) => connect(`mongodb://${env.MODE}`), { scope: 'worker' }),
    };
  },
});
export const { Given, When, Then, Before, After, current, state } = root;
