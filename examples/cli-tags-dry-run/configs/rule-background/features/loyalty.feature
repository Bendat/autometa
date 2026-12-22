# #region backgrounds
Feature: Loyalty points

  Background:
    Given the café is open

  Rule: Members pay with points

    Background:
      Given Maya has 20 loyalty points

    Scenario: Maya pays for an espresso
      When Maya pays 5 points for an espresso
      Then Maya has 15 points left
# #endregion
