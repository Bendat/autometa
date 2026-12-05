Feature: A look-alike that a careless filter would also select

  Scenario: Only the file that was asked for runs
    Given this scenario is intentionally skipped
    When the runner evaluates tags
    Then this scenario should not execute
