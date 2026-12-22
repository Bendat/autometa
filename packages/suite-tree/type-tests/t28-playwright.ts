// D-192: the four Playwright names are reserved, a node declares which of `page` and `context` it needs, and without
// `@autometa/playwright-loader/world` (which this program does not import) a world has none of them.
import { defineSuite, named } from '@autometa/suite-tree';
import { root } from './suite';

export const screen = root.group('t28', { playwright: ['page', 'context'] });
screen.module('t28-none', { playwright: [] });

// @ts-expect-error request and browserName are always there, so they are not declared
root.group('t28-request', { playwright: ['request'] });
// @ts-expect-error only page and context can be declared
root.group('t28-other', { playwright: ['browser'] });

screen.When('the world has no page here', (world) => {
  // @ts-expect-error `page` is typed by the augmentation alone
  world.page;
  // @ts-expect-error nor `context`
  world.context;
  // @ts-expect-error nor `request`
  world.request;
  // @ts-expect-error nor `browserName`
  world.browserName;
});

// @ts-expect-error nor can a provider's dep name it
named(root, 'page');

// @ts-expect-error "page is one of Playwright's fixtures on the world"
defineSuite({ fixtures: () => ({ page: () => 1 }) });
// @ts-expect-error `context` is reserved, from a group as from the root
root.group('t28-context', { fixtures: ({ fixture }) => ({ context: fixture(() => 1) }) });
// @ts-expect-error `request` is reserved, for a package fixture too
root.group('t28-package', { fixtures: ({ packageFixture }) => ({ request: packageFixture(() => 1) }) });
// @ts-expect-error `browserName` is reserved
root.group('t28-browser', { fixtures: () => ({ browserName: () => 'chromium' }) });
