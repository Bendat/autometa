Feature: {primitive}, {any} and {unknown} from v0 are not provided
  The v0 catch-all types are intentionally left out of the pasted definitions:

  - {primitive} guessed at values: it turned words such as active or missing
    into true or undefined, guessed the number locale (1,000 versus 1.000),
    dropped leading zeros and lost precision on large integers.
  - {any} and {unknown} matched everything, greedily, which makes expressions
    ambiguous.

  Pasting the v0 definitions does not bring them back. A step that still uses
  one of them cannot be compiled, so no line can match it, and compiling its
  expression names the missing type. See 07-migrating-from-v0-primitive.feature
  for the replacements.

  Scenario Outline: {<type>} is not registered
    Then the parameter type "boolean" is registered
    But the parameter type "<type>" is not registered
    And compiling "the value is {<type>}" fails with "Undefined parameter type '<type>'"

    Examples:
      | type      |
      | primitive |
      | any       |
      | unknown   |

  Scenario Outline: A step that still uses {<type>} never matches
    Then compiling "the value is {<type>}" fails with "Undefined parameter type '<type>'"
    But 'the value is 42' does not match any step

    Examples:
      | type      |
      | primitive |
      | any       |
      | unknown   |
