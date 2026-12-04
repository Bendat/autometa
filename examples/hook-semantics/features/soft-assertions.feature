@soft-assertions
Feature: Soft assertions fail the step at its end, and list every failure
  `ensure(x)` is hard: the first failed assertion throws and the step stops.
  `ensure.soft(x)` collects its failure instead, so the next line still runs,
  and the step fails when it ends, listing every failure in order.
  `ensure.all(() => ...)` is the block form: the hard assertions inside it are
  collected too, and the block throws one aggregated error at its end.

  Matcher values (`is.any(String)`, `is.objectContaining({ ... })`, ...) stand
  in for the parts of an expected value that vary.

  The steps are registered in src/soft-assertions.steps.ts. The scenarios that
  carry the expected-failure tag fail on purpose. The integration test checks
  their error messages and which steps ran, from the journal.

  Scenario: Soft checks that all pass leave the step green
    Given an order with totals of 2 issues, 3 cities and 4 chunks
    Then the totals are checked softly as 2 issues, 3 cities and 4 chunks

  @expected-failure
  Scenario: A step with failing soft checks runs to its end and lists every failure
    Given an order with totals of 2 issues, 3 cities and 4 chunks
    Then the totals are checked softly as 9 issues, 3 cities and 8 chunks
    And this step is never reached

  @expected-failure
  Scenario: A hard assertion in the same step is listed after the soft failures
    Given an order with totals of 2 issues, 3 cities and 4 chunks
    Then the totals are checked softly, then one hard check expects 7 chunks

  @expected-failure
  Scenario: A precondition error in the step is listed after the soft failures
    Given an order with totals of 2 issues, 3 cities and 4 chunks
    Then a soft check fails, then a precondition throws

  @expected-failure
  Scenario: A block of hard assertions inside ensure.all is collected and reported once
    Given an order with totals of 2 issues, 3 cities and 4 chunks
    Then the totals are checked in a block as 5 issues, 3 cities and 6 chunks

  Scenario: A soft check of a throwing function
    Then parsing a malformed body throws, checked softly

  Scenario: Matcher values stand in for the parts of the order that vary
    Given an order with totals of 2 issues, 3 cities and 4 chunks
    Then the order matches the shape with any id and a price close to 4.5

  @expected-failure
  Scenario: A failed matcher value prints readably in the step failure
    Given an order with totals of 2 issues, 3 cities and 4 chunks
    Then the order is expected to match a ticket that starts with "inv_"
