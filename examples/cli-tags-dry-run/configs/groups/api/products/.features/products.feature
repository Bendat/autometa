Feature: Products

  @smoke
  Scenario: List the products
    Given the products service is up
    When a client lists the products
    Then at least one product is returned

  Scenario: Look up one product
    Given the products service is up
    When a client looks up a product by sku
    Then that product is returned
