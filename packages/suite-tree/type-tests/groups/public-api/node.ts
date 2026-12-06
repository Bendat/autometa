// src/groups/public-api/node.ts   (imported as "#groups/public-api")
import { slot } from '@autometa/suite-tree';
import { root } from '../../suite';
import { CatalogueService, e } from '../../support';

export const publicApi = root.group('public-api', {
  env: (parent) => ({
    PUBLIC_API_URL: e.url().default('http://localhost:3000'),
    MODE: parent.MODE.narrow((m): m is 'ci' | 'deployed' => m !== 'local'),
  }),
  state: { lastSearch: slot<string[]>() },
  fixtures() {
    return { catalogue: ({ http }) => new CatalogueService(http) };
  },
});
export const { Given, When, Then } = publicApi;
