Feature: Orders

  @slow
  Scenario: Search orders by prefix
    Given the orders service is up
    When a client searches orders by prefix
    Then matching orders are returned
