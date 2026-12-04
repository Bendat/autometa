@playbook @dto-builder
Feature: Build API request bodies with a DTO builder
  A playbook for @autometa/dto-builder in an API suite: one builder for the
  POST /orders body with custom fluent methods, built synchronously with
  buildSync() or asynchronously with build(), and posted to the Brew Buddy API.
  Builder: src/builders/order-request.builder.ts.
  Steps: src/steps/order-request-builder.ts.

  Background:
    Given the Brew Buddy API base URL is configured
    And the inventory for "Flat White" is set to 50 drinks
    And the inventory for "Espresso" is set to 50 drinks

  Scenario: buildSync builds a request body in a synchronous helper
    When I post the oat Flat White order built synchronously for "builder.playbook@example.com"
    Then the API accepts the built order
    And the created order belongs to loyalty member "builder.playbook@example.com"

  Scenario: Custom and generated builder methods chain in any order
    When I post an order for "builder.playbook@example.com" built by chaining custom and generated methods
    Then the API accepts the built order
    And the created order is "paid" with 3 items
    And the created order belongs to loyalty member "builder.playbook@example.com"

  Scenario: defaultSync builds the default request body
    When I post the default order request
    Then the API accepts the built order
    And the created order contains only the default drink

  Scenario: buildSync surfaces validation errors and skipValidation bypasses them
    Then building an order with no items using buildSync throws "An order request needs at least one item"
    When I post an order with no items built with skipValidation
    Then the API rejects the built order with status 422 and reason "items are required"

  Scenario: build() still awaits an asynchronous validator
    When I post a menu-checked order for "Flat White" built with build()
    Then the API accepts the built order

  Scenario: build() rejects when the asynchronous validator fails
    Then building a menu-checked order for "Unicorn Frappe" with build() rejects with "Not on the menu: Unicorn Frappe"

  Scenario: buildSync refuses to run an asynchronous validator
    Then building a menu-checked order with buildSync throws a TypeError that points to build()
