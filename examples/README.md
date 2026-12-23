# Autometa Examples

This workspace hosts living documentation for Autometa. Each example package demonstrates a complete acceptance workflow against the reference features in `.features` and the companion API deployed from `.api`.

## Layout

```
examples/
  .api/               # Minimal REST API powering end-to-end scenarios
  .features/          # Authoritative feature files shared by all examples
  cafe-guide/         # The finished project of the guide: every code block of the guide is a region of a file here, and a spec checks it
  events-di-tags/     # Event listeners with DI resolve() + tags; step reporter playbook (vitest)
  jest-functions/     # Jest-based step definitions using functional style
  parameter-types/    # Parameter types pasted onto a suite tree's root, run under Vitest and Jest (self-contained)
  runner-composition/ # The HTTP app composed as suite-tree fixtures, run by standalone and Vitest (shared http features)
  standard-decorators/ # Standard (TC39) decorators and `accessor` fields in step files, run by standalone, Vitest, Jest and Playwright (self-contained)
  suite-tree-cafe/    # A project written as a suite tree, run by standalone, Vitest, Jest and Playwright (self-contained)
  test-kinds/         # Two kinds of test over one features folder, each an environment with its own glue (self-contained)
  vitest-functions/   # Vitest step definitions using functional style
```

  ### Quick tip: `.not` everywhere

  Assertion plugins now support negation out of the box. In any example you can write:

  ```
  Then the response status should not be 404
  And the response header "content-type" should not equal "text/plain"
  ```

  Behind the scenes, the plugin is re-instantiated with a negated `ensure`, so your existing matchers work unchanged.

## Development Flow

1. Capture behaviour in `.features` using Gherkin. Treat these as business-facing documentation and acceptance criteria.
2. Expand the API inside `.api` only when a feature requires new capabilities.
3. Mirror the features in each example package so users can compare implementations across runtimes and styles.
4. Keep scenarios comprehensive: data tables, outlines, tag filtering, magic tags (`@skip`, `@only`), HTTP interactions, and custom helpers.

All packages will build on the shared features to keep the documentation consistent and minimise divergence across examples.
