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
    Then the orders module calls the cafe at the root's base URL

  Scenario: A table gives each order a typed row
    When the customer orders these drinks:
      | quantity | drink    |
      | 2        | latte    |
      | 1        | espresso |
    Then the totals are 8 and 3

  Scenario: A table the step may not get is optional
    Given the customer is one of these regulars:
      | name |
      | Sam  |
    Then the customer is still "Sam"

  Scenario: A doc string is parsed and checked before the step runs
    When the customer leaves this note:
      """json
      { "for": "Maya", "text": "extra hot" }
      """
    Then the note is for Maya and reads "extra hot"

  Scenario: A table of any fields is read with one cell type
    When the customer describes an order field by field:
      | drink    | latte           |
      | quantity | 2               |
      | size     | #notpresent     |
      | note     | #null           |
      | extras   | ["oat","honey"] |
    Then the order described is exactly:
      """json
      { "drink": "latte", "quantity": 2, "note": null, "extras": ["oat", "honey"] }
      """
