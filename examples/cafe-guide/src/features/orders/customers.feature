Feature: Walk-ins and regulars

  # #region orders-walk-in
  Scenario: A walk-in customer orders a cortado
    When the customer orders 1 cortado
    Then the order is in the name of "a walk-in customer"
  # #endregion

  # #region orders-tagged
  @regular
  Scenario: A regular's order carries their name
    When the customer orders 1 espresso
    Then the order is in the name of "Maya"
  # #endregion
