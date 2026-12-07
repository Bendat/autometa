Feature: The bills module talks to its own service

  Scenario: The module's calls go to the bills service
    Then the bills service is called at "https://cafe.example/bills/total"

  Scenario: The bills client is built from the module's own http client
    Then the bills client asks for "https://cafe.example/bills/total"
