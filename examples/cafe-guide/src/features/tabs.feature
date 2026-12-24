Feature: The tab

  # #region tab-scenarios
  Scenario: A customer puts a drink on the tab
    When the customer puts a latte on the tab
    Then the tab is 4

  Scenario: Each scenario starts with an empty tab
    Then the tab is 0
  # #endregion
