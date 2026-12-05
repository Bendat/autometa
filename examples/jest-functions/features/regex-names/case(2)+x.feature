Feature: A second file with parentheses and a plus sign in its name

  Scenario: The parentheses in the file name are plain characters
    Given this scenario is intentionally skipped
    When the runner evaluates tags
    Then this scenario should not execute
