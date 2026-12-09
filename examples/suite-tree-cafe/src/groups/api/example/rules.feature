Feature: Rule hooks in the example module

  Scenario: A scenario outside any rule meets no rule hook
    Then no rule hook has run

  Rule: Mornings

    Scenario: The rule's hooks ran before its first scenario, the group's first
      Then the rule hooks ran: "api before Mornings, example before Mornings"

    Scenario: A second scenario of the rule does not run them again
      Then the rule hooks ran: "api before Mornings, example before Mornings"

  @late
  Rule: Evenings

    Scenario: The first rule ended, the module's hook before the group's, and the tagged hook ran
      Then the rule hooks ran: "api before Mornings, example before Mornings, example after Mornings, api after Mornings, api before Evenings, example before Evenings, example late Evenings (@late)"
