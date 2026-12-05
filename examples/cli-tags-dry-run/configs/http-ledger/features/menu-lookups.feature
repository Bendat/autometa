Feature: Menu lookups leave an HTTP exchange record

  Scenario: A price lookup is recorded on the step that made it
    Given the menu service is running
    When I ask the menu service for the espresso price
    Then the menu service answered with status 200
    And the scenario's ledger holds 1 exchange

  Scenario: A lookup that needed a retry is one record with two attempts
    Given the menu service is running
    And the menu service is busy for its first answer
    When I ask the menu service for the espresso price, retrying once
    Then the menu service answered with status 200
    And the scenario's ledger holds 1 exchange
