@owner:orders-team
Feature: Backoffice - Orders cancellations submodule discovery
  Scenario: Discover backoffice/orders/cancellations steps and features
    Given the backoffice orders cancellations submodule is discoverable
    Then the backoffice orders cancellations submodule steps should run
    And the lifecycle so far is backoffice:before > root:before
