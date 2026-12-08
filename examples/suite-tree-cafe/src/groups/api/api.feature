Feature: The api group

  Scenario: The group's steps and hooks, after the root's
    Given a root step exists
    And the api group steps are loaded
    Then the api setup ran after the root setup

  Scenario: The group's parameter type comes from the root
    Given the api group serves a cortado

  Scenario: A second service as a named fixture shares the ledger
    When I ask the cafe for a latte and the loyalty service for the card of Maya
    Then the card is Maya's, with 4 stamps
    And the ledger lists the cafe call and then the loyalty call
