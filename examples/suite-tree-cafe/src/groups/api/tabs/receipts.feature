Feature: A tab prints on the package's printer

  The tab's printer is a package fixture. It brings a matcher and a facet, so the steps use them without the module declaring either.

  Scenario: What the tab printed is on the tape
    When the tab prints "2 x espresso  6.00"
    Then the last line fits the tape
    And the tape shows "2 x espresso  6.00"
    And the tape does not show "1 x latte  4.00"

  Scenario: A line longer than the tape does not fit it
    When the tab prints "2 x espresso, one with oat milk, one without  6.00"
    Then the last line does not fit the tape
