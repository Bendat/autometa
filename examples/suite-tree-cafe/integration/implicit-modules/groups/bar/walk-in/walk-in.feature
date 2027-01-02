Feature: Walk-in

  Scenario: A walk-in orders at the bar
    When I order a latte at the bar
    Then the bar hands me a latte
