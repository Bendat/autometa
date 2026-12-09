Feature: The refunds submodule of the orders module

  Scenario: A submodule sees the steps above it, and its own step wins over the module's
    Given the api group serves a latte
    And the customer is Maya
    And the refund policy is strict
    Then the refund policy is the refunds module's
    And the hooks ran from the root to the refunds module
