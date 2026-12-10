Feature: The loyalty group needs its key

  Scenario: The key is set and hidden
    Given the loyalty key is set
    Then the loyalty key is read by name and never listed

  Scenario: The group's http client is the loyalty service's, with the key from the env
    When I look up the card of Maya
    Then the card shows 4 stamps for Maya
    And the card for Maya has 4 stamps
    And the service saw the key from the env and the ledger only the header's name
