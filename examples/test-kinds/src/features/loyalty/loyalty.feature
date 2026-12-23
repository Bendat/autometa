Feature: Loyalty stamps

  Scenario: A drink earns a stamp
    Given a card with 4 stamps
    When a drink is bought
    Then the card holds 5 stamps

  Scenario: The tenth drink starts a new card
    Given a card with 9 stamps
    When a drink is bought
    Then the card holds 0 stamps
