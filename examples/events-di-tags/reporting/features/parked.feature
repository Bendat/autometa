@reporting
Feature: Parked scenarios
  Every scenario here is left out by the tag filter or tagged @skip, so the host runner never
  runs the feature's hooks. A reporter still receives feature.started, the
  skipped scenarios and feature.completed.

  @wip
  Scenario: Parked one
    Given a basket for "Ada"

  @skip
  Scenario: Parked two
    Given a basket for "Ada"
