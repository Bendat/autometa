Feature: Orders for a customer

  Scenario: A customer orders two lattes
    Given the customer is Sam
    When the customer orders 2 latte
    Then the bill is 8
    And the order is in the name of "Sam"
