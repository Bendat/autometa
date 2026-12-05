Feature: Countries

  @smoke
  Scenario: List the countries
    Given the countries service is up
    When a client lists the countries
    Then at least one country is returned

  Scenario: Look up one country
    Given the countries service is up
    When a client looks up a country by code
    Then that country is returned
