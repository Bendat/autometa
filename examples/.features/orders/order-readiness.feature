Feature: Wait for asynchronously brewed orders
  Brewing is asynchronous: the barista accepts the order straight away and it only
  reaches its final status once the drink is finished. Steps poll the order status
  with the HTTP client's poll helper instead of sleeping for a fixed time.

  Scenario: An order eventually becomes ready
    When I place an order for "Flat White"
    And the barista starts brewing the order, ready after 3 status checks
    Then the order should eventually be "ready"
    And waiting should have taken 3 status checks and 3 requests
    And the order status should be "ready"

  Scenario: A cancelled order fails fast instead of waiting for the timeout
    When I place an order for "Espresso"
    And the barista starts brewing the order but cancels it after 2 status checks
    Then waiting for the order to be "ready" should fail because it was "cancelled"
    And waiting should have taken 2 status checks and 2 requests

  Scenario: Give up with a clear error when the order is not ready in time
    When I place an order for "Iced Cold Brew"
    And the barista starts brewing the order, ready after 10 status checks
    Then waiting at most 3 status checks for the order to be "ready" should time out
    And the timeout error should report 3 attempts and the last status "brewing"

  Scenario: Ride out a temporary status outage while waiting
    When I place an order for "Flat White"
    And the barista starts brewing the order, ready after 2 status checks
    And the order status is unavailable for the next 2 checks
    Then the order should eventually be "ready"
    And waiting should have taken 2 status checks and 4 requests
