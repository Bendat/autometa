Feature: The other module

  Scenario: The module's step of the same text is its own
    Given the api group steps are loaded
    And the api module step is visible
    Then only the other module's step ran
