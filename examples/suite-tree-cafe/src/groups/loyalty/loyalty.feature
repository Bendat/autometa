Feature: The loyalty group needs its key

  Scenario: The key is set and hidden
    Given the loyalty key is set
    Then the loyalty key is read by name and never listed
