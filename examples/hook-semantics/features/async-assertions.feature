@async-assertions
Feature: Async assertions wait for the system, and a forgotten await is caught
  `ensure.eventually(producer, { timeout, interval })` runs the producer again
  until the matcher passes, so a step can wait for a repair job to finish
  without a sleep. A producer that throws counts as a failed attempt. When the
  time is up, the failure shows the last value (or error), the number of
  attempts and how long it took.

  `ensure(promise).resolves` checks what a promise resolved to, with any
  matcher, and `rejects` checks that it failed.

  An async assertion has to be awaited. One that is not awaited can never fail
  the step, so the runner fails the step when it ends, with an AM5001 error that
  names the matcher and the line it was written on.

  The steps are registered in src/async-assertions.steps.ts. The scenarios that
  carry the expected-failure tag fail on purpose. The integration test checks
  their error messages.

  Scenario: A repair job that completes after a few checks passes eventually
    Given a repair job that completes on status check 3
    Then the repair job eventually completes within 800 milliseconds
    And the job needed 3 status checks

  Scenario: A status check that fails now and then does not fail the step
    Given a repair job whose first 2 status checks fail and then completes
    Then the repair job eventually completes within 800 milliseconds

  Scenario: What a promise resolves to is checked with the usual matchers
    Given a repair job that completes on status check 3
    Then accepting the repair job resolves to a queued job
    And accepting the repair job does not resolve to a completed job

  @expected-failure
  Scenario: A repair job that never completes fails with its last status and the attempt count
    Given a repair job that stays running
    Then the repair job eventually completes within 250 milliseconds

  @expected-failure
  Scenario: A status check that keeps failing is reported with its last error
    Given a repair job whose status checks always fail
    Then the repair job eventually completes within 250 milliseconds

  @expected-failure
  Scenario: A soft eventually failure is collected with the other soft checks
    Given a repair job that stays running
    Then the repair job is checked softly: it completes within 200 milliseconds and has 5 chunks
    And this step is never reached

  @expected-failure
  Scenario: A promise that rejects fails resolves and names the rejection
    Given a repair job that stays running
    Then a rejected status lookup is expected to resolve

  @expected-failure
  Scenario: A forgotten await fails the step, naming the matcher and the line
    Given a repair job that completes on status check 3
    Then the completion check is written without its await

  @expected-failure
  Scenario: A forgotten resolves is caught even when the check would have failed
    Given a repair job that stays running
    Then the queued check is written without its await

  Scenario: A rejection that the step handles is not a forgotten await
    Given a repair job that stays running
    Then a failing check is awaited and its failure is handled by the step

  # The step has its own 150ms timeout, so it fails long before the 5 second poll
  # would give up. The poll is stopped with the step: the After hook checks that the
  # job is not asked again.
  @expected-failure @poll-timeout
  Scenario: A step that times out stops the eventually that was still polling
    Given a repair job that stays running
    Then the repair job is polled for up to 5 seconds inside a step with a 150ms timeout
