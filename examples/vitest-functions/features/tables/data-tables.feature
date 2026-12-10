@playbook @tables
Feature: Read data tables with DataTable and compare them with the table matchers
  A playbook for the table a step receives through its `table` option (`tableOf()`):
  cucumber-js's raw/rows/hashes/rowsHash/transpose, Cucumber-JVM's row/column/cell/
  subTable/height/width/isEmpty (numbers are grid positions, the header row is
  row 0), `hashesBy`, vertical tables with `transpose: true`, and the matchers
  `toMatchTable`, `toMatchTableInAnyOrder` and `toContainTableRows`.
  Step code: src/steps/data-tables.ts. None of these scenarios calls the API.

  Every cell is a string: nothing is coerced, so "02" stays "02". A step that
  wants a number converts it on purpose.

  Scenario: raw, rows, hashes and transpose behave as in cucumber-js
    Then the table reads like cucumber-js
      | drink      | size | shots |
      | Flat White | M    | 2     |
      | Latte      | L    | 1     |
      | Mocha      | S    | 1     |

  Scenario: row, column, cell and subTable use grid positions with the header as row 0
    Then the table reads by grid position
      | drink      | size | shots |
      | Flat White | M    | 2     |
      | Latte      | L    | 1     |
      | Mocha      | S    | 1     |

  Scenario: A two-column table reads with rowsHash
    Then the key-value table reads as one object
      | region   | UK  |
      | currency | GBP |
      | retries  | 02  |

  Scenario: A vertical table reads with transpose true
    When I place an order for "Flat White" described by a vertical table
      | size  | M |
      | shots | 2 |
    Then the order has size "M" and 2 shots

  Scenario: A vertical table with several value columns gives one record per column
    Then the vertical table gives two records when transposed
      | size  | M | L |
      | shots | 2 | 1 |

  Scenario: hashesBy keys each row by the first column
    Then the menu prices read by drink and size
      |            | S    | M    | L    |
      | Flat White | 3.20 | 3.60 | 4.00 |
      | Latte      | 3.40 | 3.90 | 4.30 |

  Scenario: hashesBy can key a normal table by a named column
    Then the table is keyed by its drink column
      | drink      | size | shots |
      | Flat White | M    | 2     |
      | Latte      | L    | 1     |

  Scenario: hashesBy refuses a key that appears twice
    Then reading the table keyed by drink fails naming both rows
      | drink | size |
      | Latte | S    |
      | Mocha | M    |
      | Latte | L    |

  Scenario: Reading outside the table fails with the table's size
    Then reading past the end of the table fails with a clear error
      | drink      | size | shots |
      | Flat White | M    | 2     |
      | Latte      | L    | 1     |

  Scenario: asInstances builds one class instance per row
    Then the inventory table becomes InventoryRow instances
      | Item     | Quantity | Reports To |
      | Beans    | 12       | Sam        |
      | Oat milk | 3        | Kit        |

  Scenario: toMatchTable compares the orders with the table, in order
    Given the queue holds these orders
      | ticket | drink      | size | shots |
      | TCK-1  | Flat White | M    | 2     |
      | TCK-2  | Latte      | L    | 3     |
      | TCK-3  | Mocha      | S    | 1     |
    Then the open orders are
      | drink      | size | shots |
      | Flat White | M    | 2     |
      | Latte      | L    | 3     |
      | Mocha      | S    | 1     |
    And the open orders are, in any order
      | drink      | size | shots |
      | Mocha      | S    | 1     |
      | Flat White | M    | 2     |
      | Latte      | L    | 3     |
    And the open orders include
      | drink | shots |
      | Latte | 3     |
    And the open orders match the table, with a matcher value for the ticket
      | drink      | size |
      | Flat White | M    |
      | Latte      | L    |
      | Mocha      | S    |

  Scenario: A mismatch prints the rows as a - and + table
    Given the queue holds these orders
      | ticket | drink      | size | shots |
      | TCK-1  | Flat White | M    | 2     |
      | TCK-2  | Latte      | L    | 3     |
      | TCK-3  | Mocha      | S    | 1     |
    Then expecting this table fails showing the row diff
      | drink      | size | shots |
      | Flat White | M    | 2     |
      | Latte      | L    | 1     |

  Scenario: The any-order and contains matchers name the closest row
    Given the queue holds these orders
      | ticket | drink      | size | shots |
      | TCK-1  | Flat White | M    | 2     |
      | TCK-2  | Latte      | L    | 3     |
    Then expecting this table in any order fails naming the closest row
      | drink      | size | shots |
      | Latte      | L    | 1     |
      | Flat White | M    | 2     |
    And expecting these rows to be contained fails naming the closest row
      | drink | size | shots |
      | Latte | L    | 1     |

  Scenario: A header that matches no field is an error with a suggestion
    Given the queue holds these orders
      | ticket | drink | size | shots |
      | TCK-1  | Latte | L    | 3     |
    Then comparing with a misspelt header suggests the field
      | drink | shot |
      | Latte | 3    |
