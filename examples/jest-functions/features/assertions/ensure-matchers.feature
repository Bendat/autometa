@playbook @assertions
Feature: Assert on API responses with ensure matchers
  A playbook for the jest-style ensure matchers on real Brew Buddy responses:
  toMatchObject, toHaveProperty, rejects.toThrow, toThrow and toBe against
  literal unions. Step code: src/steps/ensure-matchers.ts.

  Failure scenarios capture the EnsureError a matcher raises and check the
  matcher name and message, so a regression in the message shape fails too.

  Background:
    Given the Brew Buddy API base URL is configured
    And the inventory for "Flat White" is set to 50 drinks
    And I place an ensure playbook order for a "Flat White" with "oat" milk

  Scenario: toMatchObject passes on a partial match of the order body
    Then the order body partially matches a queued "Flat White" with "oat" milk

  Scenario: toMatchObject fails with a diff when the body differs
    Then expecting the order body to be "ready" fails with a diff against "queued"

  Scenario: toHaveProperty checks nested paths and values
    Then the order body has these properties
      | path              | value      |
      | items[0].name     | Flat White |
      | items[0].milk     | oat        |
      | history[0].status | queued     |
    And the order body has a "ticket" property
    And the order body has no "pickupCode" property
    And the order status can be read with the key path history, 0, status

  Scenario: toHaveProperty explains a wrong value and a missing path
    Then expecting "items[0].milk" to be "almond" fails showing the actual value "oat"
    And expecting a "items[0].syrup" property fails because it does not exist

  Scenario: rejects.toThrow captures the HTTP error from a 404
    When fetching an unknown order rejects with an HTTPError
    Then the rejection reason says "Order not found"

  Scenario: rejects.toThrow fails when the request succeeds
    Then fetching the placed order does not reject
    And expecting fetching the placed order to reject fails because it resolved

  Scenario: toThrow guards a synchronous helper
    When fetching an unknown order rejects with an HTTPError
    Then reading the last response throws "No HTTP response recorded"

  Scenario: toThrow fails when the function returns normally
    Then expecting reading the last response to throw fails because it returned normally

  Scenario: toBe compares literal-union values with plain step values
    Then the placed order status is "queued"
    And the placed order status is not "ready"
    And the last response status is 201
