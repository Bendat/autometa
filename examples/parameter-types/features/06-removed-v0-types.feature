Feature: {primitive}, {any} and {unknown} from v0 are replaced by v1 types
  The v0 catch-all types are intentionally left out of the pasted definitions:

  - {primitive} guessed at values: it turned words such as active or missing
    into true or undefined, guessed the number locale (1,000 versus 1.000),
    dropped leading zeros and lost precision on large integers.
  - {any} and {unknown} matched everything, greedily, which makes expressions
    ambiguous.

  Each scenario below shows the v1 type that takes the place of one of them,
  and the value it converts to. A step that still uses one of the removed types
  matches no line at all: its expression does not compile. That is checked by
  `autometa verify` in integration/fixtures/removed-types.feature, not here.

  Scenario: A whole number that v0 {primitive} took is an {int}
    Given an order for 3 flat whites
    Then the order is recorded as:
      | field    | type   | value |
      | quantity | number | 3     |

  Scenario: A code that v0 {any} took is a {word}
    Given the tracking code is 00012345
    Then the order is recorded as:
      | field        | type   | value    |
      | trackingCode | string | 00012345 |

  Scenario: A name that v0 {unknown} took is a quoted {string}
    Given the order is for "Ada Lovelace"
    Then the order is recorded as:
      | field    | type   | value        |
      | customer | string | Ada Lovelace |
