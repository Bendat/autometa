Feature: The root of the tree

  Scenario: Root steps and hooks
    Given a root step exists
    And the root hook ran once
    Then the root setup ran first

  Scenario: A parameter type and a matcher declared on the root
    Then latte is on the menu
    And espresso is on the menu

  Scenario: The environment comes from the .env file
    Given the cafe is called "Cafe From The Env File"

  Scenario: The root's http client takes its base URL and its header from the env
    When I ask the cafe for the price of a latte
    Then the cafe answers 4
    And the cafe saw the key from the env
    And the ledger holds one exchange and the key is not in it

  Scenario: The relay token is kept out of the report
    Then the cafe's relay token never appears in what the run reports
