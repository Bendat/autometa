Feature: The api group

  Scenario: The group's steps and hooks, after the root's
    Given a root step exists
    And the api group steps are loaded
    Then the api setup ran after the root setup

  Scenario: The group's parameter type comes from the root
    Given the api group serves a cortado
