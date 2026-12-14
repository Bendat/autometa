Feature: Loyalty cards

  # #region loyalty-feature
  Scenario: A customer's card shows her stamps
    When I look up the card of Maya
    Then the card shows 4 stamps for Maya
  # #endregion

  # #region loyalty-flaky-feature
  Scenario: The loyalty service is slow to wake
    When I look up the card of Sam
    Then the service answered
    And the card shows 4 stamps for Sam
  # #endregion
