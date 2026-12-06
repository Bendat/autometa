Feature: Invoices

  Scenario: An invoice is due in 30 days
    Given an invoice is issued
    Then the invoice is due in 30 days
