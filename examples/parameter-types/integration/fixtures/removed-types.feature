Feature: Removed v0 types match no step
  The steps in configs/removed-types/steps are written the way a v0 project wrote them, with
  {primitive}, {any} and {unknown} in their expressions. None of them compiles, so no line here
  is matched: each one is an undefined step.

  Scenario: Lines a removed type would have matched
    Given the value is 42
    And the item is 7
    And the item count is 3
