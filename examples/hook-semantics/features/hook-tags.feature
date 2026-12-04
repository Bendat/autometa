@hook-tags
Feature: Tag-filtered hooks
  A hook registered with tags runs only for scenarios whose effective tags
  match. The effective tags of a scenario are its feature, rule, scenario and
  example tags merged together. Every tag entry is a Cucumber tag expression,
  and a hook with several entries runs when any one of them matches. A hook
  registered without tags runs for every scenario.

  The hooks are registered in src/hook-tags.steps.ts. Each scenario checks,
  from its own steps, which BeforeScenario hooks ran before it.

  Scenario: An untagged scenario only gets the untagged hooks
    Then the setup hooks that ran were "always"

  @seed
  Scenario: A scenario tag selects the hooks that ask for it
    Then the setup hooks that ran were "always, seed, seed-writable"

  @seed @readonly
  Scenario: A tag expression can exclude a scenario
    Then the setup hooks that ran were "always, seed"

  @support
  Scenario: Several tag entries mean any one of them
    Then the setup hooks that ran were "always, staff"

  @trace
  Scenario: Step hooks are filtered by the same tags
    Given a first step
    And a second step
    Then the trace hook ran before each of the 3 steps

  Scenario: Step hooks do not run for scenarios without their tag
    Given a first step
    Then the trace hook did not run

  Scenario Outline: Example tags select hooks per example row (<region>)
    Then the setup hooks that ran were "<hooks>"

    @eu
    Examples: European rows
      | region | hooks           |
      | EU     | always, eu-only |

    Examples: Other rows
      | region | hooks  |
      | US     | always |

  @billing
  Rule: Rule tags are inherited by the scenarios in the rule

    Scenario: A scenario inside a tagged rule gets the rule's hooks
      Then the setup hooks that ran were "always, billing"

    @seed
    Scenario: Rule and scenario tags combine
      Then the setup hooks that ran were "always, billing, seed, seed-writable"
