Feature: Brew Buddy - Menu module discovery
  Scenario: Discover brew-buddy/menu steps and features
    Given the brew-buddy app is available
    And the common steps are loaded
    And the common hook ran once
    Given the brew-buddy menu module is discoverable
    Then the brew-buddy menu module steps should run
