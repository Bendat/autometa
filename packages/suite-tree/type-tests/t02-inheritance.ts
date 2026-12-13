// Claim 2 (T2): one inheritance rule. Inherit everything, add freely, override only explicitly.
// A child that redeclares what it inherited, without saying so, is a compile error.
import type { Assert, Equal } from './schema';
import { defineMatcher, defineParameterType, fixture, override, response, slot } from '@autometa/suite-tree';
import { ContractRepairController, e, httpClient, type HttpClient } from './support';
import { root } from './suite';
import { adminApi } from './groups/admin-api/node';
import { contractRepairModule } from './groups/admin-api/contract-repair/node';

// ---- inherit everything: the module's spec is root + group + module, already merged
type M = typeof contractRepairModule['~spec'];
type _env = Assert<Equal<keyof M['env'], 'API_VERSION' | 'GATEWAY_API_KEY' | 'MODE' | 'ADMIN_API_URL'>>;
type _state = Assert<Equal<keyof M['state'], 'targetEnvironment' | 'createJob' | 'terminalJob'>>;
type _app = Assert<Equal<keyof M['app'], 'clock' | 'db' | 'contractRepair'>>;
type _top = Assert<Equal<keyof M['top'], 'http'>>;
type _params = Assert<Equal<keyof M['params'], 'statusCode' | 'jobState'>>;

// ---- add freely: a new key anywhere is fine, and siblings may add the same name independently
root.group('one', { state: { shared: slot<string>() } });
root.group('two', { state: { shared: slot<number>() } });

// ---- fixtures: an unmarked redefinition is an error; override(...) is the explicit way
adminApi.module('plain-copy', {
  // @ts-expect-error  fixture contractRepair is inherited: replace it with override(...), returning a value assignable to the inherited one
  fixtures() { return { contractRepair: ({ http, env }) => new ContractRepairController(http, env) }; },
});
const withOverride = adminApi.module('with-override', {
  fixtures() {
    return {
      // uses the parent's value and another fixture (D-30): `http` is the inherited http, `app.clock` an inherited service
      contractRepair: override(({ http, env, app }) => {
        app.clock.now();
        return new ContractRepairController(http.with({ baseUrl: `${env.ADMIN_API_URL}/v2` }), env);
      }),
    };
  },
});
type _kept = Assert<Equal<keyof typeof withOverride['~spec']['app'], 'clock' | 'db' | 'contractRepair'>>;
// the inherited value's type is what the override receives: http is an HttpClient, not unknown
adminApi.module('override-sees-parent', {
  fixtures() { return { http: override(({ http }) => { const h: HttpClient = http; return h.with({ baseUrl: 'x' }); }) }; },
});
adminApi.module('override-wrong-type', {
  // @ts-expect-error  fixture http is inherited: replace it with override(...), returning a value assignable to the inherited one
  fixtures() { return { http: override(() => 'not a client') }; },
});
adminApi.module('override-nothing', {
  // @ts-expect-error  fixture nothingHere marks override(...) but nothing is inherited under that name
  fixtures() { return { nothingHere: override(() => 1) }; },
});
adminApi.module('reserved', {
  // @ts-expect-error  fixture state is a built-in name of the world: pick another name
  fixtures() { return { state: () => 1 }; },
});
adminApi.module('reserved-feature', {
  // @ts-expect-error  fixture feature is a built-in name of the world: pick another name
  fixtures() { return { feature: () => 1 }; },
});
adminApi.module('reserved-rule', {
  // @ts-expect-error  fixture rule is a built-in name of the world (a rule hook's): pick another name
  fixtures() { return { rule: () => 1 }; },
});
// a package fixture (top level) is replaced the same way, and stays top level
const swapped = adminApi.module('swapped', { fixtures() { return { http: override(({ http }) => http) }; } });
type _topKept = Assert<Equal<keyof typeof swapped['~spec']['top'], 'http'>>;
// @ts-expect-error  a second http fixture, unmarked, would shadow the package's: it is inherited
root.group('shadow-http', { fixtures() { return { http: httpClient() }; } });

// ---- state: the same type again is fine; a conflicting type is an error
adminApi.module('same-state', { state: { targetEnvironment: slot<string>() } });
adminApi.module('conflicting-state', {
  state: {
    // @ts-expect-error  state slot targetEnvironment is inherited with another type
    targetEnvironment: slot<number>(),
  },
});
adminApi.module('has', {
  state: {
    // @ts-expect-error  state slot name "has" is reserved: state.has(...) uses it
    has: slot<boolean>(),
  },
});

// ---- env: refine through the parent handle; redefining, widening, or reusing a key with another type is an error
adminApi.module('refine', {
  env: (parent) => ({ REQUEST_TIMEOUT: e.int().default(30), API_VERSION: parent.API_VERSION.default('v2') }),
});
adminApi.module('redefine-env', {
  // @ts-expect-error  env key API_VERSION is inherited: refine it with parent.API_VERSION.required(), .default(), .narrow() or .secret()
  env: () => ({ API_VERSION: e.int() }),
});
adminApi.module('widen-env', {
  // @ts-expect-error  Property 'optional' does not exist on type 'Refined<string, false, false>' (required -> optional is not a refinement)
  env: (parent) => ({ API_VERSION: parent.API_VERSION.optional() }),
});
const narrowedMode = adminApi.module('narrow-env', {
  env: (parent) => ({ MODE: parent.MODE.narrow((m): m is 'ci' => m === 'ci') }),
});
type _narrow = Assert<Equal<ReturnType<typeof narrowedMode.current>['env']['MODE'], 'ci'>>;

// ---- parameter types: an inherited name cannot be registered again
adminApi.module('param-dup', {
  parameterTypes: [
    // @ts-expect-error  statusCode is already registered on an ancestor: names are unique across the tree
    defineParameterType({ name: 'statusCode', regexp: /\d+/, transformer: Number }),
  ],
});

// ---- matchers: an inherited name cannot be registered again (no silent replacement)
adminApi.module('matcher-dup', {
  assertions: {
    matchers: {
      // @ts-expect-error  matcher toBeISODate is inherited: pick another name
      toBeISODate: defineMatcher({ check: (actual: string) => ({ pass: actual.length > 0 }) }),
    },
  },
});

// ---- and a fixture that is only added, not inherited, needs no marker
adminApi.module('added', { fixtures() { return { stamp: fixture(() => Date.now(), { scope: 'feature' }) }; } });
void response;
