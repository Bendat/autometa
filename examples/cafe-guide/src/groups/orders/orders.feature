Feature: Orders for a customer

  # #region orders-feature
  Scenario: A walk-in customer orders two lattes
    When the customer orders 2 latte
    Then the bill is 8
    And the order is in the name of "a walk-in customer"

  Scenario: A customer is named by a step
    Given the customer is Sam
    When the customer orders 1 cortado
    Then the order is in the name of "Sam"
  # #endregion

  # #region orders-tagged
  @regular
  Scenario: A regular's order carries her name
    When the customer orders 1 espresso
    Then the order is in the name of "Maya"
  # #endregion
