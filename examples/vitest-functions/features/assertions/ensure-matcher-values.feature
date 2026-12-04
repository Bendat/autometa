@playbook @assertions
Feature: Assert on API responses with matcher values, soft checks and ensure.all
  A playbook for `is.*` matcher values (`is.any`, `is.stringMatching`,
  `is.objectContaining`, ...), `ensure.soft(x)` and `ensure.all(() => ...)` on
  real Brew Buddy responses. Step code: src/steps/ensure-matcher-values.ts.

  Matcher values stand in for the parts of a response that change on every run
  (ids, tickets, timestamps, totals), so one expected object can describe the
  whole body. `ensure.soft(x)` collects a failure instead of throwing it, so a
  Then step can report every wrong field at once; `ensure.all(...)` does the
  same for a block of ordinary assertions.

  Failure scenarios capture the error and check the message a reader would see,
  so a change to the output fails the scenario. (A step that fails softly fails
  the scenario itself; examples/hook-semantics runs those on purpose.)

  Background:
    Given the Brew Buddy API base URL is configured
    And the inventory for "Flat White" is set to 50 drinks
    And I place an ensure playbook order for a "Flat White" with "oat" milk

  Scenario: Matcher values describe the fields that change on every run
    Then the order body matches the queued shape described with matcher values

  Scenario: Matcher values nest inside arrays and other matcher values
    Then the order body has a Flat White line inside an array matcher

  Scenario: A failed matcher value prints readably and shows only the real difference
    Then expecting a ticket that starts with "ORD-" fails showing the matcher value

  Scenario: ensure.soft checks every field of the order in one step
    Then the order is checked softly: status "queued", 1 item, ticket TCK-nnnn

  Scenario: ensure.soft takes a function subject
    When fetching an unknown order rejects with an HTTPError
    Then reading the last response throws "No HTTP response recorded", checked softly

  Scenario: ensure.all reports every failed assertion in the block at once
    Then expecting wrong status "ready" and wrong item count 3 fails with both listed
