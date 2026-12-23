Feature: A slow loyalty service

  # #region loyalty-flaky-feature
  Scenario: The loyalty service is slow to wake
    When I look up the card of Sam
    Then the service answered
    And the card shows 4 stamps for Sam
  # #endregion
