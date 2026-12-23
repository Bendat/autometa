Feature: Loyalty cards

  Scenario: A customer's card shows her stamps
    When I look up the card of Maya
    Then the card shows 4 stamps for Maya
