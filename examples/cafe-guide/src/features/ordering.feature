Feature: Ordering a drink

  # #region ordering-first
  Scenario: A customer orders a latte
    When a customer orders a latte
    Then the café accepts the order
    And the order is for a latte
    And the tab is 4
  # #endregion
