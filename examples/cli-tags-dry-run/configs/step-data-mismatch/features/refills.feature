Feature: Refills

  Scenario: The refills are listed
    Given the shop is open
    And these refills are due
      | drink | size |
      | Latte | L    |

  Scenario: A table the step does not declare
    Given the shop is open
    Then the shop shows today's opening hours
      | day    | hours       |
      | Monday | 08:00-17:00 |
