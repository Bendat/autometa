Feature: Standard decorators in a step file's classes

  Scenario: A class decorator labels the class
    Then the till class is labelled "Till (Till)"

  Scenario: An accessor decorator sees every write
    Given a till
    When 3 is rung up
    And 4 is rung up
    Then the till holds 7
    And the audit log reads "total=3, total=7"
