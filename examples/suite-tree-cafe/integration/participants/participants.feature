Feature: Participants on Playwright

  Scenario: Two people, each in a browser of their own
    Given Johnny is a customer
    And Sara is a barista
    Then Johnny is signed in as "johnny"
    And Sara is signed in as "sara"

  Scenario: The customer's sign-in is kept for the worker
    Given Johnny is a customer
    Then Johnny is signed in as "johnny"

  Scenario: A participant nobody bound
    Given Johnny is a customer
    Then Maria is signed in as "maria"

  Scenario: A role whose sign-in fails
    Given Sam is a guest
    Then Sam is signed in as "sam"
