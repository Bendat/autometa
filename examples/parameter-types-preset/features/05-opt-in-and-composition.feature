Feature: The preset is opt-in and composes with your own parameter types
  Nothing from the preset is registered by default. You register it on the
  runner builder, either whole or one definition at a time, next to your own
  parameter types. Parameter type names are unique per runner.

  These scenarios build separate runners (the builder code is in
  src/steps/isolated-runner.steps.ts) and run a one-step scenario through each,
  using the same plan-and-execute pipeline as the Vitest and Jest integrations.

  Rule: Without the preset, the v0 names are not registered

    Scenario: A runner without the preset does not know the v0 names
      Given a runner built without the preset
      Then it does not know the parameter types "boolean, bool, date, ordinal, text"

    Scenario: A step that uses {date} without the preset never matches
      The run reports an undefined step. The step-definition suggestions
      include the {date} expression; compiling that expression against the
      runner's registry names the missing parameter type.

      Given a runner built without the preset
      And it defines the step "the release ships on {date}"
      When it runs the step "the release ships on 2024-03-01"
      Then the scenario fails with "No step definition matched"
      And the failure suggests the close match "Given the release ships on {date}"
      And compiling "the release ships on {date}" against it fails with "Undefined parameter type 'date'"

    Scenario: The same step matches once the preset is registered
      Given a runner built with the preset
      And it defines the step "the release ships on {date}"
      When it runs the step "the release ships on 2024-03-01"
      Then the step receives:
        | type | value                    |
        | Date | 2024-03-01T00:00:00.000Z |

  Rule: Individual definitions can be cherry-picked next to your own types

    Scenario: Only {date} and {ordinal} from the preset, plus a custom {priority}
      Given a runner that cherry-picks the date and ordinal definitions next to its own priority type
      Then it knows the parameter types "date, ordinal, priority"
      And it does not know the parameter types "boolean, bool, text"
      Given it defines the step "the {ordinal} task is {priority} priority and due {date}"
      When it runs the step "the 2nd task is high priority and due 2024-03-01"
      Then the step receives:
        | type   | value                    |
        | number | 2                        |
        | string | HIGH                     |
        | Date   | 2024-03-01T00:00:00.000Z |

    Scenario: Types that were not picked stay unregistered
      Given a runner that cherry-picks the date and ordinal definitions next to its own priority type
      And it defines the step "the task is done: {boolean}"
      When it runs the step "the task is done: true"
      Then the scenario fails with "No step definition matched"

  Rule: A name can only be registered once per runner

    Scenario: Adding your own {date} after the preset fails when the runner is created
      Given a runner that registers the preset and then its own date type
      When the runner is created
      Then creating it fails with "There is already a parameter type with name date"

    Scenario: Adding your own {date} before the preset fails the same way
      Given a runner that registers its own date type and then the preset
      When the runner is created
      Then creating it fails with "There is already a parameter type with name date"

    Scenario: To use your own {date}, leave the preset's {date} out
      Given a runner that swaps the preset's date type for its own
      Then it knows the parameter types "boolean, bool, date, ordinal, text"
      Given it defines the step "the invoice is due {date}"
      When it runs the step "the invoice is due 31/12/2024"
      Then the step receives:
        | type | value                    |
        | Date | 2024-12-31T00:00:00.000Z |
