Feature: The board

  # #region menu-table
  Scenario: The board shows the prices
    Then the board shows these prices:
      | drink    | price |
      | espresso | 3     |
      | latte    | 4     |
  # #endregion

  # #region menu-doc-string
  Scenario: The board carries a special
    Then the board's special is on the menu:
      """json
      { "special": "cortado" }
      """
  # #endregion
