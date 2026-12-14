@owner:finance-team
Feature: Backoffice - Reports module discovery
  Scenario: Discover backoffice/reports steps and features
    Given the common steps are loaded
    And the platform app is available
    And the backoffice reports module is discoverable
    Then the backoffice reports module steps should run
    And the backoffice setup ran before the root setup
