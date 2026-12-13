@owner:orders-team
Feature: Backoffice - Orders module discovery
  Scenario: Discover backoffice/orders steps and features
    Given the backoffice orders module is discoverable
    Then the backoffice orders module steps should run
    And the lifecycle so far is backoffice:before > root:before
