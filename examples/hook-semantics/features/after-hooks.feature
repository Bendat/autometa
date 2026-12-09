@after-hooks
Feature: Every After hook runs, and every failure is reported
  Teardown hooks keep running when one of them throws. A single failure is
  reported as it was thrown; several failures are combined into one error
  whose `cause` lists each of them. Before hooks stay fail-fast: the first
  failure stops the scenario, but its After hooks still run.

  After hooks run in reverse order: a higher `order` runs earlier. The
  After hooks in src/after-hooks.steps.ts, in the order they run:

    order 5  "record outcome"     every scenario in this feature, reads its status
    order 4  "save screenshot"    every scenario in this feature
    order 3  "upload report"      only @broken-report, always throws
    order 2  "flaky cleanup"      only @flaky-cleanup, always throws
    order 1  "release resource"   every scenario in this feature

  Scenarios tagged @expected-failure fail on purpose. The integration test
  checks how they fail and which hooks ran, from the journal.

  Scenario: Teardown runs from the highest order to the lowest
    Given a resource is acquired

  @expected-failure @flaky-cleanup
  Scenario: A failing After hook does not stop the hooks after it
    Given a resource is acquired

  @expected-failure @flaky-cleanup @broken-report
  Scenario: Several failing After hooks are reported together
    Given a resource is acquired

  @expected-failure @broken-setup
  Scenario: A failing Before hook stops the scenario but not its teardown
    Given a resource is acquired

  @expected-failure @flaky-step-cleanup
  Scenario: Every AfterStep hook runs when one of them fails
    Given a resource is acquired
    Then this step is never reached

  @expected-failure @failing-step-and-hook
  Scenario: A failing AfterStep hook does not hide the step's own error
    Then this step fails and its AfterStep hook fails too
