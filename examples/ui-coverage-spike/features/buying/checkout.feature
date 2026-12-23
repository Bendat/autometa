Feature: Buying plants

  Scenario: A shopper buys a plant
    Given a shopper on "the plants list"
    And they add the first plant to the basket
    When they check out from the basket
    Then the order is confirmed

  Scenario: A shopper picks a large pot
    Given a shopper on the "Parlour palm" page
    When they choose the "Large" pot
    And they add it to the basket
    Then the basket holds 1 item
