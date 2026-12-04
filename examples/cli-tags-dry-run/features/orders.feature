@orders
Feature: Ordering coffee

  Background:
    Given the coffee bar is open

  @smoke
  Scenario: Order a single espresso
    When I order 1 espresso
    Then the order total is 2.50 EUR

  @slow
  Scenario: Order a round for the whole office
    When I order 12 flat whites
    Then the order total is 42.00 EUR

  Scenario Outline: Order a <size> latte
    When I order 1 <size> latte
    Then the order total is <total> EUR

    @smoke
    Examples: Everyday sizes
      | size  | total |
      | small | 3.00  |

    @seasonal
    Examples: Holiday sizes
      | size  | total |
      | giant | 5.50  |

  @loyalty
  Rule: Loyalty members get ten percent off

    Scenario: A member orders an espresso
      Given I am a loyalty member
      When I order 1 espresso
      Then the order total is 2.25 EUR

    @smoke
    Scenario: A member orders a medium latte
      Given I am a loyalty member
      When I order 1 medium latte
      Then the order total is 3.15 EUR
