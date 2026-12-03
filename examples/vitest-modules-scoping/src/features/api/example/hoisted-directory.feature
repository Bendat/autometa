Feature: Hoisted feature using directory scoping

  Scenario: Uses module steps via directory scoping
    Given a root step exists
    And the root hook ran once
    And the api example module step is visible
    Then the root setup ran first
    And the api setup ran after the root setup
