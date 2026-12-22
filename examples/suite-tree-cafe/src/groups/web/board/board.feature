Feature: The drinks board on a page

  Scenario: The board shows a price
    When the board lists the latte at 4
    Then the board reads "latte 4"
