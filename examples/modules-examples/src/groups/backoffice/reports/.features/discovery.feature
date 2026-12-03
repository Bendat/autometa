Feature: Backoffice - Reports module discovery
  Scenario: Discover backoffice/reports steps and features
    Given the common steps are loaded
    And the common hook ran once
    And the backoffice reports module is discoverable
    Then the backoffice reports module steps should run
