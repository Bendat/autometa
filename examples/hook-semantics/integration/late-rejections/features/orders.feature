Feature: Orders

  Scenario: an order is taken
    Given an order is placed
    Then the order is open
