Feature: Orders
  The hook of the kind FORGETFUL_HOOK names checks the order and forgets to await the check.

  Scenario: An order is placed
    Given an order is placed
    Then the order is open
