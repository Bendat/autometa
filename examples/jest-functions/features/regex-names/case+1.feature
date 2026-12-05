Feature: A feature file whose name has regular-expression characters
  Jest reads the file filters it is given as regular expressions, so the CLI passes a file by its exact path.

  Scenario: The plus sign in the file name is a plain character
    Given this scenario is intentionally skipped
    When the runner evaluates tags
    Then this scenario should not execute
