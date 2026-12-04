@scope(api:example)
Feature: Hoisted feature using @scope

  Scenario: Uses module steps via tag scoping
    Given a root step exists
    And the root hook ran once
    And the api example module step is visible
    Then the api setup ran after the root setup
