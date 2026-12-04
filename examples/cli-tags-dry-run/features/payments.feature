@payments
Feature: Paying for coffee

  Background:
    Given the coffee bar is open
    And I order 1 espresso

  @smoke
  Scenario: Pay by card
    When I pay by card
    Then the payment is accepted

  @slow @cash
  Scenario: Pay with exact cash
    When I pay by cash
    Then the payment is accepted
