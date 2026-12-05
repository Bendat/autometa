Feature: Cafe orders are measured against the cafe spec

  Scenario: Browse the orders
    Given the cafe service is running
    When I list the orders
    Then the cafe answered with status 200

  Scenario: Place an order
    Given the cafe service is running
    When I place an order for "flat white"
    Then the cafe answered with status 201

  Scenario: Reject an order without an item
    Given the cafe service is running
    When I place an order without an item
    Then the cafe answered with status 400

  Scenario: Place an order while the kitchen is closed
    Given the cafe service is running
    And the kitchen is closed
    When I place an order for "flat white"
    Then the cafe answered with status 503

  Scenario: Read an order that exists
    Given the cafe service is running
    And an order for "espresso" was placed
    When I read the order
    Then the cafe answered with status 200

  Scenario: Read an order that is gone
    Given the cafe service is running
    When I read order "ord-404"
    Then the cafe answered with status 404

  Scenario: Review the audit trail
    Given the cafe service is running
    When I read the audit trail
    Then the cafe answered with status 200
