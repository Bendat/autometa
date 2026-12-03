@reporting @expected-failures
Feature: Failure reporting
  When a step fails or goes pending, the steps after it never run. A reporter
  still receives a skipped event for each of them, so it can show the whole
  scenario. These scenarios fail on purpose: the integration tests assert on
  what the reporter received.

  Scenario: A failing step skips the rest of the scenario
    Given a basket for "Grace"
    When I add 1 "latte" at £3.00
    And the payment provider declines the card
    Then the basket total is £3.00
    And a receipt is emailed

  Scenario: A pending step marks the scenario pending and skips the rest
    Given a basket for "Linus"
    When I redeem my loyalty points
    Then the basket total is £0.00

  Scenario: An argument that cannot be converted fails the step before its handler runs
    Given a basket for "Edsger"
    When I add 1 "mocha" at £free
    Then the basket total is £0.00

  Scenario: An undefined step fails like any other step
    Given a basket for "Ken"
    When I pay with a voucher
    Then the basket total is £0.00
