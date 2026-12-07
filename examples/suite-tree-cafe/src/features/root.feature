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
