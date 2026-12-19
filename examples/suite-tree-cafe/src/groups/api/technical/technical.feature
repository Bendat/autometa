Feature: Technical Karate-style HTTP steps for cafe orders

  Scenario: Placing and fetching a cafe order with technical HTTP steps
    Given the header "x-trace" is "cafe-tier1"
    And the request body is:
      """json
      {
        "drink": "latte",
        "quantity": 2,
        "size": "12oz",
        "shots": 2
      }
      """
    When I POST /orders
    Then the status is 201
    And the response header "content-type" is "#regex ^application/json"
    And the response matches:
      """json
      {
        "id": "#uuid",
        "drink": "#toBeOnTheMenu",
        "quantity": 2,
        "size": "12oz",
        "shots": 2,
        "status": "queued",
        "total": 8,
        "path": "/orders",
        "key": "#ignore"
      }
      """
    And I save the response as "placed"
    When I GET /orders/#(placed.data.id)
    Then the status is "OK"
    And the response contains:
      """json
      {
        "id": "#(placed.data.id)",
        "drink": "latte",
        "status": "queued"
      }
      """

  Scenario: Posting a request body loaded from a payload file
    Given the request body is the file "latte-order.json"
    When I POST /orders
    Then the status is "2xx"
    And the response contains:
      | drink  | latte  |
      | status | queued |

  Scenario: Checking an out-of-stock 409 error response
    Given the request body is:
      """json
      {
        "drink": "decaf"
      }
      """
    When I POST /orders
    Then the status is 409
    And the response matches:
      """json
      {
        "error": "OUT_OF_STOCK",
        "reason": "Inventory depleted for decaf"
      }
      """

  Scenario: Preserving repeated and trailing path slashes
    When I GET /missing//resource/
    Then the status is 404
    And the response contains:
      | response error | nothing at /missing//resource/ |

  # #region json-outline
  Scenario Outline: An order whose <case> is wrong, in the words a request uses
    When I place an order with:
      | drink   | quantity   |
      | <drink> | <quantity> |
    Then the cafe refuses the order

    Examples:
      | case                | drink       | quantity    |
      | drink is absent     | #notpresent | 2           |
      | drink is null       | #null       | 2           |
      | drink is a number   | 42          | 2           |
        | quantity is null    | latte       | #null       |
      | quantity is text    | latte       | two         |
      | quantity is a quote | latte       | "2"         |

  Scenario Outline: A valid order is taken whatever else is left out
    When I place an order with:
      | drink   | quantity   |
      | <drink> | <quantity> |
    Then the cafe takes the order

    Examples:
      | drink | quantity    |
      | latte | 2           |
      | latte | #notpresent |
  # #endregion json-outline
