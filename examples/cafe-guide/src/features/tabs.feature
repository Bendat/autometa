Feature: The tab

  # #region tab-scenarios
  Scenario: A customer puts an order on the tab
    When a customer orders a latte
    And the customer puts the order on the tab
    Then the tab is 4

  Scenario: Each scenario starts with an empty tab
    Then the tab is 0
  # #endregion
