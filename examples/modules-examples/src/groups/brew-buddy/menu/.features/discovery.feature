@owner:brew-team
Feature: Brew Buddy - Menu module discovery
  Scenario: Discover brew-buddy/menu steps and features
    Given the brew-buddy app is available
    And the common steps are loaded
    And the brew-buddy menu module is discoverable
    Then the brew-buddy menu module steps should run
    And the lifecycle so far is root:before > brew-buddy:before

  Scenario: Each scenario gets its own world and app
    When the brew-buddy app audits menu-listed > menu-viewed
    Then the brew-buddy audit log is menu-listed > menu-viewed
    And the brew-buddy setup ran after the root setup
