Feature: Admin users

  @slow
  Scenario: Export every user
    Given the admin service is up
    When an admin exports all users
    Then a complete export is produced
