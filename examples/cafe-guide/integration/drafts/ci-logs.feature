Feature: The morning rush

  Scenario: A customer orders a latte
    When a customer orders a latte
    Then the café accepts the order

  Scenario: The order names the wrong drink
    When a customer orders a latte
    Then the order is for a cortado
