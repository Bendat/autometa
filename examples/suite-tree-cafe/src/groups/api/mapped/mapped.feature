Feature: Mapped business steps for cafe orders and loyalty cards

  Scenario: Submitting and retrieving an order with mapped steps and outcome checks
    When a barista submits an order for "latte"
      | quantity | 2 |
      | shots    | 3 |
    Then the cafe accepts the order
    And my "Submit Cafe Order" request succeeded
    And the submitted order details include:
      | status | queued |
      | drink  | latte  |
    And the hand-written step sees the queued latte order
    When the barista retrieves the submitted order
    Then the retrieved order matches the submission
    And my "Fetch Cafe Order" request succeeded with "OK"

  Scenario: Refusing an out-of-stock order keeps business language in the feature
    When a barista submits an order for "decaf"
    Then the cafe refuses the order because "Inventory depleted for decaf"
    And my "Submit Cafe Order" request failed
    And my "Submit Cafe Order" request failed with "Conflict"

  Scenario: Re-targeted mapped pack calls the derived loyalty service client
    When I check the loyalty balance for "Maya"
    Then the loyalty balance shows 4 stamps for "Maya"
    And my "Check Loyalty Card" request succeeded

  Scenario: Multi-service OpenAPI spec pack routes each operation to its own service client
    When a guest places a "espresso" order and earns loyalty points
    Then the OpenAPI order is recorded as queued
    When the guest views loyalty status for "Sam"
    Then the OpenAPI loyalty record confirms 4 stamps

  Scenario: A mapped pack reaches the client a class holds
    Given the desk has already pulled the card of "Maya"
    When the desk looks up the card of "Maya"
    Then the desk sees 4 stamps

  # #region setup
  Scenario: A request made in a Given must succeed
    Given the cafe has an order for "latte"
    When the barista retrieves the submitted order
    Then the retrieved order matches the submission

  Scenario: Setup that is meant to be refused
    Given the cafe has already turned down "decaf"
    Then the cafe refuses the order because "Inventory depleted for decaf"
  # #endregion setup
