Feature: The terrace in winter

  @skip
  Scenario: A customer orders outside
    When a customer orders a latte
    Then the café accepts the order

  Scenario: A customer orders inside
    When a customer orders a latte
    Then the café accepts the order
