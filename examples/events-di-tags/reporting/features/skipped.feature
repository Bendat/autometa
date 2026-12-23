@reporting
Feature: Skipped scenarios
  The tag filter in autometa.config.ts excludes @wip scenarios, and @skip skips
  a scenario by default. The host runner reports both as skipped and never runs them. A reporter still
  hears about each one: scenario.started, then scenario.completed with status
  "skipped" and the reason, between the scenarios that run.

  Scenario: Runs first
    Given a basket for "Ada"
    Then the basket total is £0.00

  @wip
  Scenario: Excluded by the tag filter
    Given a basket for "Ada"

  @skip
  Scenario: Marked with the skip tag
    Given a basket for "Ada"

  Scenario Outline: Brewing <drink>
    Given a basket for "Ada"
    When I add 1 "<drink>" at £2.50
    Then the basket total is £2.50

    Examples: Hot
      | drink      |
      | Flat White |

    @wip
    Examples: Cold
      | drink     |
      | Cold Brew |

  Rule: Loyalty

    @wip
    Scenario: Excluded inside a rule
      Given a basket for "Ada"

    Scenario: Runs inside a rule
      Given a basket for "Ada"
      Then the basket total is £0.00

  Scenario: Runs last
    Given a basket for "Ada"
    Then the basket total is £0.00
