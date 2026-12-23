# #region orders-feature
Feature: Orders

  Scenario: The bill is the sum of what was ordered
    Given a new order
    When the customer orders 2 latte
    And the customer orders 1 espresso
    Then the bill is 11
# #endregion
