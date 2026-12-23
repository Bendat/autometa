# Test kinds example: one set of features, two kinds of test

Two apps of a café, `orders` and `loyalty`, tested two ways from the same `.feature` files. Each kind of test is an
environment in `autometa.config.ts`, and each app is a group, found from its folder. It needs no services and no
network access.

```
src/
  features/          the specification, a folder for each app: every kind runs these files
  glue/domain/       the `domain` kind: steps that call each app's model, on the standalone runtime
  glue/component/    the `component` kind: steps that go through each app's requests and replies, on Vitest
  lib/               the apps
```

```bash
pnpm run features             # both kinds, one after the other
pnpm run features:domain      # autometa run -e domain
pnpm run features:component   # autometa run -e component
pnpm run type-check
```

The docs page [Run several kinds of test from one project](../../documentation/website/docs/how-to/running/test-kinds.md)
shows these files.
