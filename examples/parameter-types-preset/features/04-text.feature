Feature: {text} reads quoted text without the quotes
  {text} matches text in double or single quotes and gives the step handler
  the text between them. A backslash-escaped quote of the same kind does not
  end the text, and the escape sequence is passed through unchanged (the
  backslash stays). The built-in {string} type, by contrast, removes the
  backslash. Unquoted text does not match.

  Scenario: Double and single quotes are both accepted and removed
    When the banner reads "Welcome back"
    Then the banner text is exactly:
      """
      Welcome back
      """
    When the banner reads 'Welcome back'
    Then the banner text is exactly:
      """
      Welcome back
      """

  Scenario: The other kind of quote needs no escaping
    When the banner reads 'Say "cheese"'
    Then the banner text is exactly:
      """
      Say "cheese"
      """
    When the banner reads "It's here"
    Then the banner text is exactly:
      """
      It's here
      """

  Scenario: An escaped quote does not end the text and keeps its backslash
    When the banner reads "Say \"cheese\""
    Then the banner text is exactly:
      """
      Say \"cheese\"
      """
    When the banner reads 'It\'s here'
    Then the banner text is exactly:
      """
      It\'s here
      """

  Scenario: The built-in {string} removes the backslash instead
    When the banner is set with the built-in string type to "Say \"cheese\""
    Then the banner text is exactly:
      """
      Say "cheese"
      """

  Scenario: Empty quotes give empty text
    When the banner reads ""
    Then the banner text is empty

  Scenario: Unquoted text is not {text}
    Then 'the banner reads "Welcome"' matches only the step "the banner reads {text}"
    But 'the banner reads Welcome' does not match any step
