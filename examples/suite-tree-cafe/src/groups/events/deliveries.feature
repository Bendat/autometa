Feature: Deliveries from the supplier
  The supplier publishes each delivery to a queue, and the queue pushes it to the cafe.

  Scenario: A delivery is booked in and the stockroom is told
    When the supplier announces a delivery of 12 cartons of "oat milk"
    Then the delivery is booked in
    When the stockroom collects its messages about the delivery
    Then the stockroom is told that 12 cartons of "oat milk" arrived

  Scenario: A notice of an empty delivery is turned away
    When the supplier announces a delivery of 0 cartons of "oat milk"
    Then the delivery notice is turned away
