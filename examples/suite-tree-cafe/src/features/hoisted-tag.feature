@scope(api:example)
Feature: A feature outside the module's folder, placed by a tag

  Scenario: The tag gives the feature the module's steps
    Given a root step exists
    And the root hook ran once
    And the api group steps are loaded
    And the api module step is visible
    Then the api setup ran after the root setup
    And only the example module's step ran
