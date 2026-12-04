@reporting
Feature: Checkout reporting
  A reporter subscribed to step and scenario events sees every step of every
  scenario, in order, with the keyword, the resolved arguments, the status and
  how long the step handler took.

  Background:
    Given a basket for "Ada"

  Scenario: Paying for a basket
    When I add 2 "flat white" at £3.50
    And the barista takes 40 milliseconds to prepare the order
    Then the basket total is £7.00

  Rule: Discount codes

    Scenario Outline: Applying discount code <code>
      When I add <quantity> "espresso" at £2.50
      And I apply the discount code "<code>"
      Then the basket total is <total>

      Examples:
        | quantity | code | total |
        | 2        | HALF | £2.50 |
        | 1        | NONE | £2.50 |
