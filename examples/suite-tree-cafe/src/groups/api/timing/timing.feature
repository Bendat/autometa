Feature: When a scenario began

  Scenario: A Before hook and a later step read the same start
    Given a moment passes
    Then the step reads the start the Before hook read

  Scenario: The next scenario has a start of its own
    Then this scenario started after the one before it

  Scenario: A facet judges every drink with the root's matcher
    Then the menu serves a latte and a cortado
    And the menu does not serve a list with tea on it
