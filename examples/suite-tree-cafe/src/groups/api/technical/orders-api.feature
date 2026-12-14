Feature: Orders API
  The cafe's orders service, called the way a contract test calls it: the verb, the route and the status are in the
  text. The base URL, the api-key and the barista's token come from the client (node.ts), so no scenario repeats them.

  # #region background
  Background:
    Given the request body is the file "latte-order.json"
    When I POST /orders
    Then the status is 201
    And I save the response as "placed"
  # #endregion background

  # #region read
  Scenario: Reading the order back
    When I GET /orders/#(placed.data.id)
    Then the status is "OK"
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
        "total": "#number",
        "path": "#string",
        "key": "#ignore"
      }
      """
  # #endregion read

  # #region update
  Scenario: Changing the order, then reading it back
    Given the request body is:
      """json
      {
        "drink": "cortado",
        "quantity": 3,
        "size": "16oz"
      }
      """
    When I PUT /orders/#(placed.data.id)
    Then the status is 200
    And the response contains:
      | drink  | cortado |
      | size   | 16oz    |
      | status | queued  |
    And I save the response as "changed"
    When I GET /orders/#(changed.data.id)
    Then the response contains:
      """json
      {
        "quantity": 3,
        "total": 12,
        "shots": 1
      }
      """
  # #endregion update

  # #region patch
  Scenario: Moving the order along with a partial update
    Given the request body is:
      """json
      { "status": "brewing" }
      """
    When I PATCH /orders/#(placed.data.id)
    Then the status is 200
    And the response contains:
      """json
      {
        "drink": "latte",
        "status": "brewing"
      }
      """
  # #endregion patch

  # #region delete
  Scenario: Cancelling the order
    When I DELETE /orders/#(placed.data.id)
    Then the status is 204
    When I GET /orders/#(placed.data.id)
    Then the status is 404
    And the response matches:
      """json
      { "error": "order not found" }
      """
  # #endregion delete

  # #region outline
  Scenario Outline: Pricing <drink> by the cup
    Given the request body is:
      """json
      {
        "drink": "<drink>",
        "quantity": <quantity>
      }
      """
    When I POST /orders
    Then the status is 201
    And the response contains:
      """json
      {
        "drink": "<drink>",
        "total": <total>
      }
      """

    Examples:
      | drink    | quantity | total |
      | espresso | 1        | 3     |
      | latte    | 2        | 8     |
      | cortado  | 3        | 12    |
  # #endregion outline

  # #region errors
  Scenario: An order nobody placed is a 404
    When I GET /orders/#(uuid)
    Then the status is 404
    And the response contains:
      | response error | order not found |

  Scenario: An order with no drink is refused with the fields that are wrong
    Given the request body is:
      """json
      { "quantity": 0 }
      """
    When I POST /orders
    Then the status is 400
    And the response matches:
      """json
      {
        "error": "VALIDATION_FAILED",
        "fields": {
          "drink": "is required",
          "quantity": "#regex ^must be a whole number"
        }
      }
      """
  # #endregion errors
