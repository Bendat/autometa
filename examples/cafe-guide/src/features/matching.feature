Feature: The menu matches what the café sells

  # #region menu-matcher
  Scenario: Every drink on the menu is one the café sells
    Then every drink on the café's menu is one it sells
  # #endregion

  # #region menu-queued
  Scenario: An order for a drink on the menu is queued
    When a customer orders a cortado
    Then a cortado is queued to be made
  # #endregion
