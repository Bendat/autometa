@owner:brew-team
Feature: Brew Buddy - Orders module discovery
  Scenario: Discover brew-buddy/orders steps and features
    Given the brew-buddy orders module is discoverable
    When the brew-buddy app audits order-placed
    Then the brew-buddy orders module steps should run
    And the brew-buddy audit log is order-placed
    And the lifecycle so far is root:before > brew-buddy:before
