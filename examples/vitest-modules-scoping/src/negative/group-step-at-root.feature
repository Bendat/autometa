# Expected to FAIL. Run by integration/modules-scoping-playbook.test.mjs through
# vitest.negative.config.ts, not by test:tags / test:directory.
#
# Inheritance goes one way: groups see root steps, but a step registered on the
# "api" group environment is undefined for a feature that runs in the root
# environment (this feature has no @scope tag and is not under a group path).
Feature: Group steps are not visible at the root

  Scenario: An api group step is undefined for a root feature
    Given a root step exists
    And the api group steps are loaded
