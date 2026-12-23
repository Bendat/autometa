Feature: Orders at the counter

  Scenario: An order is taken at the counter
    When a barista takes an order at the counter:
      | drink | latte |
      | name  | Maya  |
      | cups  | 2     |
    Then the café takes the order
    And the order is made out to "Maya"

  Scenario: A sold-out drink is refused
    When a barista takes an order for "decaf"
    Then the café refuses the order because "Inventory depleted for decaf"

  Scenario: An order is looked up at the counter
    Given the café has taken an order for "cortado"
    When the barista looks the order up
    Then the order is still waiting
