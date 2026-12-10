Feature: Migrating from v0 {primitive}
  Replace each {primitive} with the narrowest type that says what the step
  expects. The handler then receives a typed value and nothing is guessed:

  - a whole number: {int} (number)
  - a decimal number: {float} (number)
  - quoted text: {string} or the pasted v0 {text} (string)
  - a single word, code or run of digits: {word} (string)
  - true or false: the pasted v0 {boolean} (boolean)
  - an ISO date or date-time: the pasted v0 {date} (Date)
  - genuinely mixed values: a narrow parameter type of your own

  This example's custom type is {jsonLiteral} (src/parameter-types.ts): it only
  matches JSON literals and lets JSON.parse decide the value.

  Scenario: One type per kind of value
    Given an order for 3 flat whites
    And each one costs 4.5
    And the order is for "Ada Lovelace"
    And the order status is pending
    And gift wrapping is true
    And the order is due 2024-03-01
    Then the order is recorded as:
      | field     | type    | value                    |
      | quantity  | number  | 3                        |
      | unitPrice | number  | 4.5                      |
      | customer  | string  | Ada Lovelace             |
      | status    | string  | pending                  |
      | giftWrap  | boolean | true                     |
      | due       | Date    | 2024-03-01T00:00:00.000Z |

  Scenario: Words stay words
    v0 {primitive} turned active into true and missing into undefined.

    Given the order status is active
    Then the order is recorded as:
      | field  | type   | value  |
      | status | string | active |
    Given the order status is missing
    Then the order is recorded as:
      | field  | type   | value   |
      | status | string | missing |

  Scenario: Digits that are not numbers keep every character
    v0 {primitive} dropped leading zeros and rounded integers above 2^53.

    Given the tracking code is 00012345678901234567890
    Then the order is recorded as:
      | field        | type   | value                   |
      | trackingCode | string | 00012345678901234567890 |

  Scenario Outline: A narrow JSON literal type for settings that really are mixed (<literal>)
    When the setting "<key>" is set to <literal>
    Then the setting "<key>" holds a <type> shown as "<shown>"

    Examples:
      | key     | literal         | type    | shown         |
      | retries | 3               | number  | 3             |
      | ratio   | 0.25            | number  | 0.25          |
      | offset  | -1.5e3          | number  | -1500         |
      | verbose | true            | boolean | true          |
      | proxy   | null            | null    | null          |
      | label   | "nightly build" | string  | nightly build |

  Scenario Outline: The JSON literal type does not guess (<text>)
    Then 'the setting "mode" is set to 3' matches only the step "the setting {string} is set to {jsonLiteral}"
    But 'the setting "mode" is set to <text>' does not match any step

    Examples:
      | text      |
      | active    |
      | missing   |
      | undefined |
      | 1,000     |
      | 1,5       |
      | 007       |
