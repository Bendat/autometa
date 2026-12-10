Feature: {date} reads ISO dates and date-times as Date objects
  {date} matches an ISO 8601 date-time that carries Z or an explicit offset
  (seconds and fractional seconds are optional) or a plain YYYY-MM-DD date.
  The step handler receives a Date for that exact instant:

  - A plain YYYY-MM-DD date is midnight UTC, not local midnight. West of UTC
    that instant falls on the previous local calendar day, so read it with the
    getUTC* methods.
  - A date-time with an offset is the same instant expressed in UTC.
  - A date-time without Z or an offset does not match at all, so {date} never
    guesses which time zone was meant.

  The suite pins its time zone to America/New_York (UTC-5 in March) so that the
  difference between UTC and local time is visible on every machine.

  Background:
    Given the tests run in the "America/New_York" time zone

  Scenario: A plain calendar date is midnight UTC
    Given the release is scheduled for 2024-03-01
    Then the release date is the instant "2024-03-01T00:00:00.000Z"
    And in UTC the release falls on "2024-03-01"
    But in local time the release falls on "2024-02-29"

  Scenario Outline: A date-time with an offset is the same instant in UTC (<written>)
    Given the release is scheduled for <written>
    Then the release date is the instant "<instant>"

    Examples:
      | written                       | instant                  |
      | 2024-03-01T06:07:08Z          | 2024-03-01T06:07:08.000Z |
      | 2024-03-01T06:07:08.123Z      | 2024-03-01T06:07:08.123Z |
      | 2024-03-01T06:07:08.123+02:00 | 2024-03-01T04:07:08.123Z |
      | 2024-03-01T23:30:00-05:00     | 2024-03-02T04:30:00.000Z |
      | 2024-03-01T06:07Z             | 2024-03-01T06:07:00.000Z |

  Scenario Outline: Text that is not an ISO date with a zone does not match (<text>)
    Then 'the release is scheduled for 2024-03-01' matches only the step "the release is scheduled for {date}"
    But 'the release is scheduled for <text>' does not match any step

    Examples:
      | text                |
      | 2024-03-01T06:07:08 |
      | 01/03/2024          |
      | 1 March 2024        |
      | tomorrow            |
