Feature: Lines that match no step
  Each scenario holds lines that the v1 types refuse, so `autometa verify` reports them as undefined.
  The first scenario is a control: its line does match, so the report shows that the matching ran.

  Scenario: Control: a line that matches
    Given I am 1st in the queue

  Scenario: Words that are not booleans match no step
    Given the "dark-mode" feature flag is yes
    And the "beta-search" feature flag is 1
    And the newsletter opt-in is True

  Scenario: Text that is not an ISO date with a zone matches no step
    Given the release is scheduled for 2024-03-01T06:07:08
    And the release is scheduled for 01/03/2024
    And the release is scheduled for tomorrow

  Scenario: Text that is not an ordinal matches no step
    Given I am first in the queue
    And I am 1 in the queue
    And I am #1 in the queue

  Scenario: Unquoted text matches no step
    When the banner reads Welcome

  Scenario: A value that is not a JSON literal matches no step
    When the setting "mode" is set to active
    And the setting "mode" is set to 1,000
    And the setting "mode" is set to 007
