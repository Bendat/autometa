Feature: Standard decorators in a step file's classes

  Scenario: A class decorator labels the class
    Then the till class is labelled "Till (Till)"

  Scenario: An accessor decorator sees every write
    Given a till
    When 3 is rung up
    And 4 is rung up
    Then the till holds 7
    And the audit log reads "total=3, total=7"

  Scenario: A private injected accessor is given its fixture
    When the cashier rings up "espresso"
    And the cashier rings up "scone"
    Then the receipts read "espresso, scone"
    And the cashier keeps the scenario's receipts
