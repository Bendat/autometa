@perf @orders
Feature: The order rush

  @perf:weight=2
  Scenario: Order a latte
    When a customer orders a latte
    Then the café accepts the order

  Scenario: Order a cortado and look it up
    When a customer orders a cortado
    Then the café accepts the order
    And the order can be looked up
