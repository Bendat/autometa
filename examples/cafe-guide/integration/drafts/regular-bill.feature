Feature: A regular's bill, added up wrongly

  @regular
  Scenario: A regular is charged twice over
    When the customer orders 1 espresso
    Then the bill is 6
