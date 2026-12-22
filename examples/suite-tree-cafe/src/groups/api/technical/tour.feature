Feature: The technical HTTP steps, one feature at a time
  Each scenario shows one thing the steps do. Most call the cafe's /echo route, which answers with what it was sent.

  # #region base-url
  Scenario: Pointing the rest of the scenario at another base URL
    When I GET /health
    And I save the response as "service"
    Given the base url is "#(service.data.url)"
    When I GET /menu/espresso
    Then the status is 200
    And the response contains:
      | drink | espresso |
  # #endregion base-url

  # #region headers
  Scenario: Sending headers with one request
    Given the header "x-request-id" is "#(uuid)"
    And the headers are:
      | x-trace  | tour-1     |
      | x-sent   | #(now)     |
    When I GET /echo
    Then the status is 200
    And the response contains:
      """json
      {
        "headers": {
          "x-request-id": "#uuid",
          "x-trace": "tour-1",
          "x-sent": "#regex ^\\d{4}-\\d{2}-\\d{2}T"
        }
      }
      """
  # #endregion headers

  # #region query
  Scenario: Sending query parameters
    Given the query parameter "drink" is "latte"
    And the query parameters are:
      | size  | 12oz |
      | extra | 2    |
    When I GET /echo
    Then the response contains:
      """json
      {
        "query": { "drink": "latte", "size": "12oz", "extra": "2" }
      }
      """

  Scenario: Putting the query in the route
    When I GET /orders?drink=cortado
    Then the status is 200
    And the response contains:
      """json
      { "orders": "#[]" }
      """
  # #endregion query

  # #region body
  Scenario: Sending a body written in the feature, and one read from a file
    Given the request body is:
      """json
      { "drink": "espresso", "quantity": 1, "size": "8oz" }
      """
    When I POST /orders
    And I save the response as "first"
    Then the status is 201
    Given the request body is the file "double-order.json"
    When I POST /orders
    Then the status is 201
    And the response contains:
      """json
      { "drink": "espresso", "quantity": 2, "size": "8oz", "total": 6 }
      """
  # #endregion body

  # #region text-body
  Scenario: Sending text as it is
    Given the header "content-type" is "text/plain"
    And the request body is:
      """
      two flat whites, please
      """
    When I POST /echo
    Then the response contains:
      """json
      { "body": "two flat whites, please" }
      """
  # #endregion text-body

  # #region functions
  Scenario: Encoding a value with a function
    Given the header "x-credential" is "#(base64('barista:espresso1'))"
    And the query parameter "price" is "#(cents('4.5'))"
    And the request body is:
      """json
      {
        "order": "#(base64(json(file('latte-order.json'))))",
        "note": "#(urlencode('flat white & oat milk'))"
      }
      """
    When I POST /echo
    Then the response contains:
      """json
      {
        "headers": { "x-credential": "YmFyaXN0YTplc3ByZXNzbzE=" },
        "query": { "price": "450" },
        "body": {
          "order": "eyJkcmluayI6ImxhdHRlIiwicXVhbnRpdHkiOjIsInNpemUiOiIxMm96Iiwic2hvdHMiOjJ9",
          "note": "flat%20white%20%26%20oat%20milk"
        }
      }
      """

  Scenario: Reading a value back out of an encoded field
    Given the request body is:
      """json
      { "order": "#(base64(json(file('latte-order.json'))))" }
      """
    When I POST /echo
    And I save the response as "echoed"
    Given the query parameter "quantity" is "#(parseJson(decodeBase64(echoed.data.body.order)).quantity)"
    When I GET /echo
    Then the response contains:
      """json
      { "query": { "quantity": "2" } }
      """

  Scenario: A body that a function makes is sent as the text it is
    Given the header "content-type" is "text/plain"
    And the request body is:
      """
      #(base64url(json(file('latte-order.json'))))
      """
    When I POST /echo
    Then the response contains:
      """json
      { "body": "eyJkcmluayI6ImxhdHRlIiwicXVhbnRpdHkiOjIsInNpemUiOiIxMm96Iiwic2hvdHMiOjJ9" }
      """
  # #endregion functions

  # #region verbs
  Scenario: Every verb the steps know
    When I POST /echo
    Then the response contains:
      | method | POST |
    When I PUT /echo
    Then the response contains:
      | method | PUT |
    When I PATCH /echo
    Then the response contains:
      | method | PATCH |
    When I DELETE /echo
    Then the response contains:
      | method | DELETE |
    Given the request body is:
      """
      { "status": "queued" }
      """
    When I QUERY /echo
    Then the response contains:
      | method | QUERY |
    When I OPTIONS /orders
    Then the status is 204
    And the response header "allow" is "GET, HEAD, POST, PUT, PATCH, DELETE, QUERY, OPTIONS"
    When I HEAD /health
    Then the status is 200
  # #endregion verbs

  # #region absolute-url
  Scenario: A full URL replaces the client's base URL
    When I GET /health
    And I save the response as "service"
    When I GET #(service.data.url)/menu/cortado
    Then the status is 200
    And the response contains:
      | drink | cortado |
  # #endregion absolute-url

  # #region saved
  Scenario: Reading a saved response later
    Given the request body is:
      """json
      { "drink": "latte" }
      """
    When I POST /orders
    And I save the response as "order"
    Given the header "x-order-id" is "#(order.data.id)"
    And the header "x-order-status" is "#(order.status)"
    And the header "x-order-type" is "#(order.headers.content-type)"
    When I GET /echo
    Then the response contains:
      """json
      {
        "headers": {
          "x-order-id": "#uuid",
          "x-order-status": "201",
          "x-order-type": "application/json"
        }
      }
      """
  # #endregion saved

  # #region setup
  Scenario: A request that sets the scenario up must succeed
    Given the request body is:
      """json
      { "drink": "latte" }
      """
    And POST /orders succeeded
    And I save the response as "placed"
    When I GET /orders/#(placed.data.id)
    Then the status is 200
  # #endregion setup

  # #region statuses
  Scenario: Four ways to say what the status is
    When I GET /orders/#(uuid)
    Then the status is 404
    And the status is "404"
    And the status is "Not Found"
    And the status is "not_found"
    And the status is "4xx"
  # #endregion statuses

  # #region contains-matches
  Scenario: Matches is the whole body, contains is part of it
    When I GET /menu/latte
    Then the response contains:
      | drink | latte |
    And the response matches:
      """json
      {
        "drink": "latte",
        "price": 4,
        "path": "/menu/latte",
        "key": "#ignore"
      }
      """
  # #endregion contains-matches

  # #region one-value
  Scenario: A body that is one value
    When I GET /available/latte
    Then the response matches:
      """
      true
      """
    When I GET /available/mocha
    Then the response matches:
      """
      false
      """
  # #endregion one-value

  # #region markers
  Scenario: Fuzzy markers in a body and in a table
    When I GET /menu/latte
    Then the response contains:
      """json
      {
        "drink": "#toBeOnTheMenu",
        "price": "#number",
        "path": "#regex ^/menu/",
        "key": "#notnull",
        "note": "#notpresent",
        "extra": "##string"
      }
      """
    And the response contains:
      | drink | #string  |
      | path  | #present |
  # #endregion markers

  # #region request-markers
  Scenario: Sending null, and leaving a field out
    Given the request body is:
      """json
      {
        "drink": "latte",
        "note": "#null",
        "size": "#notpresent",
        "extras": ["#notpresent", "oat milk"],
        "label": "\\#null",
        "colour": "#fff"
      }
      """
    When I POST /echo
    Then the response contains:
      """json
      {
        "body": {
          "drink": "latte",
          "note": null,
          "size": "#notpresent",
          "extras": ["oat milk"],
          "label": "\\#null",
          "colour": "\\#fff"
        }
      }
      """
  # #endregion request-markers

  # #region overlay
  Scenario: Changing a few fields of a payload file
    Given the request body is the file "latte-order.json" with:
      | drink      | flat white  |
      | quantity   | 3           |
      | shots      | #notpresent |
      | note       | #null       |
      | extras.oat | true        |
    When I POST /echo
    Then the response contains:
      """json
      {
        "body": {
          "drink": "flat white",
          "quantity": 3,
          "size": "12oz",
          "shots": "#notpresent",
          "note": null,
          "extras": { "oat": true }
        }
      }
      """
  # #endregion overlay

  # #region overlay-outline
  Scenario Outline: An order with <case> is refused
    Given the request body is the file "latte-order.json" with:
      | <field> | <value> |
    When I POST /orders
    Then the status is 400
    And the response contains:
      | error | VALIDATION_FAILED |

    Examples:
      | case                         | field    | value       |
      | no drink                     | drink    | #notpresent |
      | a null drink                 | drink    | #null       |
      | a drink that is a number     | drink    | 42          |
      | a quantity that is text      | quantity | two         |
      | a quantity in quotes         | quantity | "2"         |
      | a quantity that is zero      | quantity | 0           |
  # #endregion overlay-outline

  # #region header-checks
  Scenario: Checking a response header
    When I GET /health
    Then the response header "Content-Type" is "application/json"
    And the response header "content-type" is "#regex json$"
    And the response header "x-powered-by" is "#notpresent"
    And the response header "date" is "#present"
  # #endregion header-checks

  # #region draft
  Scenario: A header is for the next request only
    Given the header "x-trace" is "tour-draft"
    When I GET /echo
    Then the response contains:
      """json
      { "headers": { "x-trace": "tour-draft" } }
      """
    When I GET /echo
    Then the response contains:
      """json
      { "headers": { "x-trace": "#notpresent" } }
      """
  # #endregion draft

  # #region outcomes
  Scenario: The outcome steps work on the saved response too
    When I GET /orders/#(uuid)
    Then my "orders response" request failed
    And my "orders response" request failed with "Not Found"
    When I GET /health
    Then my "orders response" request succeeded
  # #endregion outcomes
