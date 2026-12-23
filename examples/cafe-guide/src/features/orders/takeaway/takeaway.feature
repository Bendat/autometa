Feature: Takeaway orders

  Scenario: A takeaway cup names the customer and the drink
    Given the customer is Maya
    When the customer orders 1 latte
    Then the cup reads "Maya: latte"
