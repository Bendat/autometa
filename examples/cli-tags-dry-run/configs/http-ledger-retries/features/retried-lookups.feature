Feature: A retried scenario starts each attempt with an empty HTTP ledger

  Scenario: The second attempt does not see the first attempt's call
    Given the menu service is running
    When I ask the menu service for the espresso price
    Then the scenario's ledger holds 1 exchange
    And the espresso lookup of this attempt can be found again
    And the kitchen is ready on the second attempt
