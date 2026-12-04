@scope-teardown
Feature: Feature and rule teardown keeps going after a failure
  AfterRule and AfterFeature hooks follow the same rule as AfterScenario
  hooks: every one of them runs even when an earlier one throws, and the
  failure is still reported. The runner reports it against the rule or
  feature suite, because these hooks run once all of its scenarios are done.

  This feature fails on purpose. The integration test checks which teardown
  hooks ran, from the journal, and that the failures were reported.

  Rule: Rule teardown

    Scenario: A scenario that passes before the rule is torn down
      Given a resource is acquired

  Rule: Another rule

    Scenario: A scenario in a second rule
      Given a resource is acquired
