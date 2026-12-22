Feature: The cafe over Playwright's request

  Scenario: A price asked without a browser
    When the price of a latte is asked with Playwright's request
    Then the price asked for is 4
