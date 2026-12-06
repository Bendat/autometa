Feature: The example module

  Scenario: A module sees its own steps, its group's and the root's
    Given a root step exists
    And the api group steps are loaded
    And the api module step is visible
    Then only the example module's step ran
