Feature: Cities

  @slow
  Scenario: Search cities by prefix
    Given the cities service is up
    When a client searches cities by prefix
    Then matching cities are returned
