@wip
Feature: Upcoming menu changes
  Still being written. autometa.config.ts excludes @wip (test.tagFilter "not @wip"),
  so these scenarios only run when a tag override selects them.

  @typo
  Scenario: A typo in a step
    Given the coffee bar is opne
    When I order 1 espresso

  @unknown-drink
  Scenario: A drink the bar does not serve yet
    Given the coffee bar is open
    When I order 1 mocha

  @ambiguous
  Scenario: Two step files define the same tip step
    Given the coffee bar is open
    When I leave a 2 EUR tip
