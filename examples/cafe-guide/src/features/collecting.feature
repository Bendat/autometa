Feature: Collecting an order

  # #region ordering-collect
  Scenario: A customer collects what they ordered
    When a customer orders a cortado
    And the customer collects the order
    Then the order is waiting to be made
    And the order is for a cortado
  # #endregion

  # #region ordering-fresh
  Scenario: Each scenario starts with nothing ordered
    Then nothing has been ordered yet
  # #endregion
