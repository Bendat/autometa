Feature: Tabs share the cafe's database

  Scenario: The morning tab uses the database
    Given a tab is open
    When "morning" uses the database
    Then the database is still open

  Scenario: The evening tab gets the database the morning tab used
    Given a tab is open
    When "evening" uses the database
    Then "evening" used the same database as "morning"
    And the tab of "The morning tab uses the database" was closed
