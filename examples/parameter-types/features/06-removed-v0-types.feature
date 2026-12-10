Feature: {primitive}, {any} and {unknown} from v0 are not provided
  The v0 catch-all types are intentionally left out of the preset:

  - {primitive} guessed at values: it turned words such as active or missing
    into true or undefined, guessed the number locale (1,000 versus 1.000),
    dropped leading zeros and lost precision on large integers.
  - {any} and {unknown} matched everything, greedily, which makes expressions
    ambiguous.

  Registering the preset does not bring them back. A step that still uses one
  of them never matches, and compiling its expression names the missing type.
  See 07-migrating-from-v0-primitive.feature for the replacements.

  Scenario Outline: {<type>} is not registered by the preset
    Given a runner built with the preset
    Then it does not know the parameter types "<type>"
    And compiling "the value is {<type>}" against it fails with "Undefined parameter type '<type>'"

    Examples:
      | type      |
      | primitive |
      | any       |
      | unknown   |

  Scenario Outline: A step that still uses {<type>} never matches
    Given a runner built with the preset
    And it defines the step "the value is {<type>}"
    When it runs the step "the value is 42"
    Then the scenario fails with "No step definition matched"

    Examples:
      | type      |
      | primitive |
      | any       |
      | unknown   |
