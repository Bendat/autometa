Feature: When a scenario began

  Scenario: A Before hook and a later step read the same start
    Then the step reads the start the Before hook read

  Scenario: The start bounds what the scenario does
    Then nothing the scenario does is older than its start

  Scenario: A facet judges every drink with the root's matcher
    Then the menu serves a latte and a cortado
    And the menu does not serve a list with tea on it
