Feature: Orders by phone

  Scenario: A phone order is ready to collect
    Given the customer is Maya
    When the customer orders 1 latte
    Then the cup reads "Maya: latte"
