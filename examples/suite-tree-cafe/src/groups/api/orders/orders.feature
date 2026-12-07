Feature: Orders share what a scenario created

  Scenario: Steps share the order an earlier step placed
    Given the customer is Maya
    When the customer orders 2 latte
    Then the order was accepted
    And the order total is 8
    And the bill is 8
    And the customer is still "Maya"

  Scenario: A later step adds to what an earlier one stored
    When the customer orders 1 espresso
    And the customer adds a tip of 1
    Then the receipt reads "a walk-in customer: 1 espresso, 4"
    And the bill is 4

  Scenario: A refused order is kept whole, status and all
    When the customer orders 0 cortado
    Then the order was refused because "an order needs at least one drink"

  Scenario: Each scenario starts with empty slots
    Then nothing has been ordered yet
    And the customer is still "a walk-in customer"

  Scenario: Reading a slot nobody set fails loudly
    When the customer asks for the order before ordering
    Then the failure names the "Place Order" slot

  Scenario: The orders module keeps the root's http client
    Then the orders service is called at "https://cafe.example/total"
