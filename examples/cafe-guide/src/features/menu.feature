Feature: The menu

  # #region menu-outline
  Scenario Outline: A drink is priced
    Given the café sells <drink>
    Then <drink> costs <price>

    Examples:
      | drink    | price |
      | espresso | 3     |
      | latte    | 4     |
      | cortado  | 4     |
  # #endregion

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

  # #region menu-call
  Scenario: The café publishes its menu
    Then the café's menu lists 3 drinks
  # #endregion
