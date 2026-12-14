Feature: Payment

  # #region payment-pending
  Scenario: Paying with a gift card
    Given a gift card is presented
  # #endregion

  # #region payment-voucher
  Scenario: Paying with a voucher
    When a customer orders a latte and pays with a voucher
    Then the café accepts the order
  # #endregion
