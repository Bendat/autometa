Feature: The café refuses what it cannot make

  # #region refusals-feature
  Scenario: A sold-out drink is refused
    When a barista submits an order for "decaf"
    Then the café refuses the order because "Inventory depleted for decaf"
    And my "Submit Order" request failed with "Conflict"

  Scenario: A drink on the menu is taken
    When a barista submits an order for "latte"
    Then the café takes the order
    And my "Submit Order" request succeeded
  # #endregion
