Feature: The bills module talks to its own service

  Scenario: The module's calls go to the bills service
    Then the bills service answers with a total of 12 at "/bills/total"

  Scenario: The bills client is built from the module's own http client
    Then the bills client reads a total of 12 at "/bills/total"

  Scenario: A pack's steps share the card they keep
    Given a new stamp card
    When the barista stamps the card 2 times
    And the barista stamps the card 3 times
    Then the card has 5 stamps
    And the card lives at "/bills/stamps"

  Scenario: A step of the module reads the card through the pack's handle
    Given a new stamp card
    When the barista stamps the card 2 times
    Then the bill shows "2 stamps at /bills/stamps"
    And the world does not hold the card

  Scenario: The pack's state starts empty in every scenario
    Then no card has been started

  Scenario: A status check narrows the response to the status it proved
    Then the bills service issues a card at "/bills/stamps"

  Scenario: The last call is asserted on without passing its response around
    Given a new stamp card
    Then the last call to the bills service was accepted as JSON
