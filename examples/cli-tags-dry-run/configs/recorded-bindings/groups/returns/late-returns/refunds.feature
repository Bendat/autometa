Feature: Refunds for returned goods

  Scenario: A refund follows the express policy of the returns group
    Given the customer has an order
    When the customer asks for a refund
    Then the refund is on the account
