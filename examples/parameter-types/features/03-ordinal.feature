Feature: {ordinal} reads 1st, 2nd, 3rd ... as numbers
  {ordinal} matches digits followed by st, nd, rd or th and gives the step
  handler the number.

  Scenario Outline: <ordinal> is the number <number>
    Given I am <ordinal> in the queue
    Then my queue position is the number <number>

    Examples:
      | ordinal | number |
      | 1st     | 1      |
      | 2nd     | 2      |
      | 3rd     | 3      |
      | 4th     | 4      |
      | 11th    | 11     |
      | 22nd    | 22     |
      | 103rd   | 103    |

  Scenario Outline: "<text>" is not an ordinal
    Then 'I am 1st in the queue' matches only the step "I am {ordinal} in the queue"
    But 'I am <text> in the queue' does not match any step

    Examples:
      | text  |
      | first |
      | 1     |
      | #1    |
      | 1 st  |
