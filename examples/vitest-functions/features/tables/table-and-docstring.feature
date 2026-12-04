@playbook @tables @docstrings
Feature: One step can take a data table and a doc string
  Gherkin 42 lets a step carry both arguments. `world.runtime.requireDataTable()`
  reads the table and `world.runtime.getDocstring()` reads the doc string of the
  same step, whichever of the two is written first.
  # A comment between description lines is allowed (Gherkin 31) and is not part
  # of the description.
  Step code: src/steps/table-and-docstring.ts. None of these scenarios calls the API.

  Scenario: The table comes first and the doc string follows
    When I place these orders with a note
      | drink      | size | shots |
      | Flat White | M    | 2     |
      | Latte      | L    | 1     |
      """
      Two oat milk, one decaf.
      """
    Then the note is "Two oat milk, one decaf." for 2 orders

  Scenario: The doc string comes first and carries a media type
    When I place these orders with a JSON note
      """json
      { "note": "no sugar", "pickup": "counter" }
      """
      | drink      | size | shots |
      | Flat White | M    | 2     |
    Then the note has pickup "counter" and applies to 1 order

  Scenario: Neither argument leaks into the next step
    When I place these orders with a note
      | drink | size | shots |
      | Mocha | S    | 1     |
      """
      Extra hot.
      """
    Then this step has no table and no doc string

  Scenario Outline: An outline fills the table and the doc string
    When I place these orders with a note
      | drink   | size   | shots   |
      | <drink> | <size> | <shots> |
      """
      Note for <drink>
      """
    Then the note is "Note for <drink>" for 1 orders

    Examples:
      | drink      | size | shots |
      | Flat White | M    | 2     |
      | Latte      | L    | 1     |
