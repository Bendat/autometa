@playbook @dto-builder
Feature: Build API request bodies with a builder
  A playbook for @autometa/dto-builder in an API suite: the defaults of the
  POST /orders body are one complete valid order, a scenario states what
  differs (variants built from with and edit), and a Gherkin table feeds with(row).
  Builder: src/builders/order-request.builder.ts.
  Steps: src/steps/order-request-builder.ts.

  Background:
    Given the Brew Buddy API base URL is configured
    And the inventory for "Flat White" is set to 50 drinks
    And the inventory for "Espresso" is set to 50 drinks

  Scenario: build() returns a request body in a synchronous helper
    When I post the oat Flat White order built synchronously for "builder.playbook@example.com"
    Then the API accepts the built order
    And the created order belongs to loyalty member "builder.playbook@example.com"

  Scenario: Variants, with and edit chain in any order
    When I post an order for "builder.playbook@example.com" built by chaining variants, with and edit
    Then the API accepts the built order
    And the created order is "paid" with 3 items
    And the created order belongs to loyalty member "builder.playbook@example.com"

  Scenario: The defaults are one whole valid order
    When I post the default order request
    Then the API accepts the built order
    And the created order contains only the default drink

  Scenario: Each builder builds its own copy
    Then two builds of one builder are separate copies, and the defaults are untouched

  Scenario: A check is a plain function over the built body
    Then checking an order with no items throws "An order request needs at least one item"
    When I post an order with no items built without the check
    Then the API rejects the built order with status 422 and reason "items are required"

  Scenario: An asynchronous check over the live menu is a function the step awaits
    When I post a menu-checked order for "Flat White"
    Then the API accepts the built order

  Scenario: The menu check fails for a drink that is not on the menu
    Then checking a menu order for "Unicorn Frappe" rejects with "Not on the menu: Unicorn Frappe"

  Scenario: A table feeds with(row): one order for each loyalty member
    When I post one order for each of these loyalty members:
      | loyaltyEmail                    |
      | ada.builder@example.com         |
      | grace.builder@example.com       |
    Then the created orders belong to these loyalty members:
      | loyaltyEmail                    |
      | ada.builder@example.com         |
      | grace.builder@example.com       |
