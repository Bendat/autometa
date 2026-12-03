# Expected to FAIL. Not matched by `.features/**/*.feature`, so normal runs skip
# it; integration/modules-playbook.test.mjs runs it explicitly.
#
# Group-local steps stay in their group: a step registered on the brew-buddy
# group environment is undefined for a backoffice feature, even though both
# groups inherit the same root steps.
Feature: Backoffice - a brew-buddy step is not visible here
  Scenario: A step from another group is undefined
    Given the common steps are loaded
    And the brew-buddy app is available
