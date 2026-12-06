Feature: Returning goods

  Scenario Outline: A customer returns an item
    When the customer returns a <item>

    @smoke
    Examples: Everyday returns
      | item           |
      | coffee machine |
      | grinder        |

    @wip
    Examples: Not yet handled
      | item   |
      | kettle |
