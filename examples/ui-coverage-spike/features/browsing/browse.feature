Feature: Browsing plants

  Scenario: A shopper finds a plant from the list
    Given a shopper on "the shop's home page"
    When they open the plants list
    And they open the "Boston fern" page
    Then they see the price "£12"

  Scenario: A shopper filters for pet-safe plants
    Given a shopper on "the plants list"
    When they filter for pet-safe plants
    Then the filters are open

  Scenario: A shopper searches for a plant
    Given a shopper on "the shop's home page"
    When they search for "palm"
    Then they are on the plants list

  Scenario: A shopper looks at the spring offers
    Given a shopper on "the shop's home page"
    When they follow the spring offers
    Then they see the offers
