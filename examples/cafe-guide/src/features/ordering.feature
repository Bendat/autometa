Feature: Ordering a drink

  # #region ordering-first
  Scenario: A customer orders a latte
    When a customer orders a latte
    Then the café accepts the order
    And the order is for a latte
    And the tab is 4
  # #endregion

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
