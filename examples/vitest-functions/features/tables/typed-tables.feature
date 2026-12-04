@playbook @tables @typed-tables
Feature: Declare a step's table and doc string, and read them typed
  A step declares its table and doc string in its options. `world.table` and
  `world.docString` are then typed, and read from the feature before the step runs:
  `tableOf({ ... })` types `hashes()`, `column(name)` and `hashesBy(name)`,
  `docStringOf.json(Schema)` types `docString.value`, and `defineTableType` /
  `defineDocStringType` register a converter that gives `value`.
  Step code: src/steps/typed-tables.ts. Declarations: src/support/typed-tables.ts.
  None of these scenarios calls the API.

  A cell is read by a parameter type, by the same name as in step text, and the
  whole cell has to match. `string`, `word` and the anonymous type take the cell's
  text as it is.

  Scenario: tableOf types the rows, and numbers arrive as numbers
    When I place these typed orders
      | drink      | size | shots |
      | Flat White | M    | 2     |
      | Latte      | L    | 1     |
    Then the typed orders arrived as text, a size and a number

  Scenario: column(name) and hashesBy(name) are typed too
    When I read these orders by column and by key
      | drink      | shots |
      | Flat White | 2     |
      | Latte      | 1     |
      | Mocha      | 3     |

  Scenario: A header matches a key as written or in camelCase
    When I read this staff list
      | Reports To | First Name | age |
      | Sam        | Kit        | 31  |

  Scenario: Parameter types in cells: the runner's own types and the built-in ones
    When I read these requests
      | method | region | retries | price |
      | get    | north  | 3       | 3.20  |
      | POST   | EU     | 0       | 4.5   |

  Scenario: string, word and the anonymous type take the cell as it is
    When the cells are read as they are written
      | quoted        | spaced      | anything       |
      | "Flat White"  | Flat White  | a, b and "c"   |

  Scenario: An empty cell is "" when untyped, undefined when optional
    When I read this table with empty cells
      | name | nickname | age | notes |
      | Lou  |          |     |       |
      | Kit  | K        | 40  | hi    |

  Scenario: A vertical table reads with transpose true, through the same declaration
    When I read an order described by a vertical table
      | size  | M |
      | shots | 2 |

  Scenario: A vertical table with several value columns gives one row per column
    When I read two orders described by a vertical table
      | size  | M | L |
      | shots | 2 | 1 |

  Scenario: A registered table type converts each row before the step runs
    When I place these order lines
      | drink      | size | shots |
      | Flat White | M    | 2     |
      | Latte      | L    | 1     |

  Scenario: A registered headerless type and a whole-table type
    When I read these drop-off points
      | 51.5072 | -0.1276 |
      | 48.8566 | 2.3522  |
    And I read this price board
      |            | S    | M    |
      | Flat White | 3.20 | 3.60 |

  Scenario: An optional table is undefined when the step has none
    When the step may have a table
    And the step may have a table
      | a |
      | 1 |

  Scenario: A doc string, with its content type
    When I read this note
      """text
      Two oat milk, one decaf.
      """

  Scenario: A JSON doc string is parsed and checked by its schema
    When I submit this typed order
      """json
      { "drink": "Latte", "size": "L", "shots": 1 }
      """

  Scenario: A registered doc-string type
    When I submit this registered order
      """json
      { "drink": "Mocha", "size": "S", "shots": 3 }
      """
    And I read this receipt
      """
      1x Mocha
      Total: 3.60
      """

  Scenario: A table and a doc string on one step, declared separately
    When I place these typed orders with a note
      | drink | size | shots |
      | Latte | L    | 1     |
      """
      Please call my name.
      """
    And I place these typed orders with a note
      """
      Doc string first
      """
      | drink | size | shots |
      | Mocha | S    | 2     |

  Scenario Outline: An outline fills the cells before they are read
    When I place these typed orders
      | drink   | size   | shots   |
      | <drink> | <size> | <shots> |
    Then the typed orders arrived as text, a size and a number

    Examples:
      | drink      | size | shots |
      | Flat White | M    | 2     |
      | Latte      | L    | 1     |
