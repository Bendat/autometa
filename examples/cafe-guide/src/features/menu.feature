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
