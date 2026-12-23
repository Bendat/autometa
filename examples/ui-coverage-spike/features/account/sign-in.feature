Feature: Signing in

  Scenario: A shopper signs in
    Given a shopper on "the sign-in page"
    When they sign in as "sam@example.test"
    Then they are told they are signed in
