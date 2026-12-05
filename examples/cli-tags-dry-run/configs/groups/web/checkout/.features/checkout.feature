Feature: Checkout

  @smoke
  Scenario: Pay for a basket
    Given a shopper has a basket
    When the shopper pays
    Then the order is confirmed
