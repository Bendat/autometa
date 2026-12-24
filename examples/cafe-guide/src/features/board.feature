Feature: The board

  # #region menu-table
  Scenario: The board shows the prices
    Then the board shows these prices:
      | drink    | price |
      | espresso | 3     |
      | latte    | 4     |
  # #endregion

  # #region menu-doc-string
  Scenario: The chalkboard has a special
    Then the chalkboard names one drink we sell:
      """
      Today's special: a cortado and a biscuit
      """
  # #endregion
