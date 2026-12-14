Feature: Ordering a drink, with a tab that does not add up

  Scenario: A customer orders a latte
    When a customer orders a latte
    Then the café accepts the order
    And the tab is 5
