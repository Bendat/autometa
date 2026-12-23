Feature: An order made out to the wrong name

  Scenario: The order is made out to someone else
    When a barista takes an order at the counter:
      | drink | latte |
      | name  | Maya  |
    Then the order is made out to "Sam"
