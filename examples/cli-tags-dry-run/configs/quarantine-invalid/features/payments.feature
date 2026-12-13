Feature: Paying at the till

  Scenario: Pay by card
    When the customer pays by card

  Scenario: Pay with a voucher
    When the customer pays with a voucher

  Scenario Outline: Pay with <method>
    When the customer pays with <method>

    Examples:
      | method |
      | cash   |
      | cheque |
