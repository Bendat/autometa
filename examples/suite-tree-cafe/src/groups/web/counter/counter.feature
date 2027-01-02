Feature: Order ahead and collect
  Customers order on the café's site and collect in store when a barista calls their order.

  Scenario: A barista calls the order a customer placed
    Given Johnny is a customer
    And Sara is a barista
    When Johnny orders a latte to collect
    Then Sara sees Johnny's latte on the board
    When Sara marks Johnny's order as ready
    Then Johnny sees their order is ready to collect
    And Sara's board no longer shows Johnny's order

  Scenario: Each person is signed in as themselves
    Given Johnny is a customer
    And Sara is a barista
    Then Johnny is signed in as "johnny@cafe.test"
    And Sara is signed in as "sara@staff.cafe.test"
    And Sara works on a tablet

  Scenario: I order for myself
    Given I am a customer
    When I order an espresso to collect
    Then I see my order is being prepared
