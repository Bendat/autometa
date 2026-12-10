Feature: {boolean} and {bool} read true and false as booleans
  The pasted v0 {boolean} type, and {bool} (the same type under its short v0
  name), match exactly the lower-case words true and false and give the step
  handler a real boolean. No other word is treated as a boolean, so yes, no,
  True, 1 or enabled do not match a step that expects {boolean}.

  Adoption: paste booleanParameterType and boolParameterType (src/parameter-types.ts)
  onto the root node's parameterTypes (src/suite.ts), or pick only the ones you need.

  Scenario: true and false become real booleans
    Given the "dark-mode" feature flag is true
    And the "beta-search" feature flag is false
    Then the "dark-mode" flag is stored as the boolean true
    And the "beta-search" flag is stored as the boolean false

  Scenario: {bool} is the same type under its v0 short name
    Given the newsletter opt-in is true
    Then the "newsletter" flag is stored as the boolean true

  Scenario Outline: "<word>" is not a boolean, so the step does not match
    Then 'the "dark-mode" feature flag is true' matches only the step "the {string} feature flag is {boolean}"
    But 'the "dark-mode" feature flag is <word>' does not match any step
    And 'the newsletter opt-in is <word>' does not match any step

    Examples:
      | word    |
      | yes     |
      | no      |
      | True    |
      | FALSE   |
      | 1       |
      | 0       |
      | enabled |
      | trueish |
