@timeouts
Feature: Per-step and per-hook timeouts
  A step or hook can declare its own `timeout`. When it runs longer, it fails
  with an ExecutionTimeoutError that names the step (keyword and text) or the
  hook (kind, name and the file and line it was written on). The handler
  cannot be cancelled; its result is abandoned.

  Without a timeout of its own, a step or hook is bounded only by the scenario
  timeout, which comes from `test.timeout` in autometa.config.ts (1500ms here).
  The scenario timeout still bounds the whole scenario, so a step timeout that
  is longer than it does not extend it.

  The steps and hooks are registered in src/timeouts.steps.ts:

    "the inventory service answers after {int}ms"    timeout 200ms
    "the report service answers after {int}ms"       no timeout
    "the archive service answers after {int}ms"      timeout 5s
    Before "warm cache"   only @slow-setup, timeout 100ms, takes 400ms
    After "flush metrics" only @slow-teardown, timeout 100ms, takes 400ms

  Scenarios tagged @expected-failure fail on purpose. The integration test
  checks their error messages.

  Scenario: A step that finishes inside its own timeout passes
    When the inventory service answers after 20ms
    Then the scenario carries on

  @expected-failure
  Scenario: A step that overruns its own timeout fails and is named
    When the inventory service answers after 800ms
    Then this step is never reached

  Scenario: A step without a timeout of its own may take longer
    When the report service answers after 400ms
    Then the scenario carries on

  @expected-failure
  Scenario: The scenario timeout bounds a step without a timeout of its own
    When the report service answers after 3000ms
    Then this step is never reached

  @expected-failure
  Scenario: A step timeout longer than the scenario timeout does not extend it
    When the archive service answers after 3000ms
    Then this step is never reached

  @expected-failure @slow-setup
  Scenario: A hook that overruns its own timeout fails and is named
    Then this step is never reached

  @expected-failure @slow-teardown
  Scenario: A timed-out After hook does not stop the hooks after it
    Then the scenario carries on
