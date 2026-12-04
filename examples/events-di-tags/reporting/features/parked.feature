@reporting
Feature: Parked scenarios
  Every scenario here is excluded by the tag filter, so the host runner never
  runs the feature's hooks. A reporter still receives feature.started, the
  skipped scenarios and feature.completed.

  @wip
  Scenario: Parked one
    Given a basket for "Ada"

  @skip
  Scenario: Parked two
    Given a basket for "Ada"
