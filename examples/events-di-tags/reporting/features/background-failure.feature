@reporting @expected-failures
Feature: Background failure reporting
  A failing Background step skips every step of the scenario it runs for.

  Background:
    Given the till is offline

  Scenario: Scenario steps are skipped when the Background fails
    Given a basket for "Barbara"
    Then the basket total is £0.00
