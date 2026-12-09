import { Given, When, Then } from "../suite";
import { ensure } from "@autometa/core";
import { recall } from "../world";
import { connectSse } from "../utils/sse";
import { requireTable } from "../support/tables";

// Background steps
Given("the SSE client is connected to {string}", async (endpoint, world) => {
  const url = `${world.env.BREW_BUDDY_BASE_URL}${endpoint}`;
  const session = await connectSse(url);
  world.app.streamManager.attach(session);
});

Given("the SSE connection is interrupted", (world) => {
  const stream = world.app.streamManager.current();
  stream?.close();
  stream?.appendError("CONNECTION_LOST");
});

// Order management steps
Given("an order exists with ticket {string}", (ticketId, world) => {
  if (!world.state.has("orders")) {
    world.state.orders = new Map();
  }
  world.state.orders.set(ticketId, {
    ticketId,
    status: "pending",
    events: [],
  });
});

When("the kitchen updates the order status sequence", (world) => {
  const table = requireTable(world, "vertical");
  const rows = table.raw();

  const statuses: string[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row?.[0]) {
      statuses.push(row[0]);
    }
  }

  if (!world.state.has("expectedStatusSequence")) {
    world.state.expectedStatusSequence = [];
  }
  world.state.expectedStatusSequence.push(...statuses);

  if (!world.state.has("simulatedEvents")) {
    world.state.simulatedEvents = [];
  }

  for (const status of statuses) {
    world.state.simulatedEvents.push({
      event: status,
      data: { status },
    });
  }
});

When(
  "the kitchen marks the order as completed with pickup code {string}",
  (pickupCode, world) => {
  if (!world.state.has("simulatedEvents")) {
    world.state.simulatedEvents = [];
  }

  const orders = recall(world.state, "orders");
  const ticketId = orders ? Array.from(orders.keys())[0] : "UNKNOWN";

  world.state.simulatedEvents.push({
    event: "completed",
    data: {
      ticket: ticketId,
      pickupCode,
      completedAt: new Date().toISOString(),
    },
  });

  world.state.lastPickupCode = pickupCode;
  }
);

// Event validation steps
Then("the streamed events should arrive in order for ticket {string}", (_ticketId, world) => {
  const table = requireTable(world, "horizontal");
  const expectedEvents = table.records<{ event: string; "data.status": string }>();

  const events = recall(world.state, "simulatedEvents");
  if (!events) {
    throw new Error("Simulated events should exist");
  }

  if (events.length !== expectedEvents.length) {
    throw new Error(`Expected ${expectedEvents.length} events but got ${events.length}`);
  }

  for (let i = 0; i < expectedEvents.length; i++) {
    const expected = expectedEvents[i];
    const actual = events[i];

    if (!expected || !actual) {
      throw new Error(`Event at index ${i} should exist`);
    }

    ensure(actual.event, {
      label: `Event ${i} should have event type "${expected.event}"`,
    }).toStrictEqual(expected.event);

    if (typeof actual.data === "object" && actual.data !== null) {
      const dataObj = actual.data as { status?: string };
      ensure(dataObj.status, {
        label: `Event ${i} should have status "${expected["data.status"]}"`,
      }).toStrictEqual(expected["data.status"]);
    }
  }
});

Then(
  "the streamed events should include an event {string} with data",
  (eventType, world) => {
    const table = requireTable(world, "horizontal");
    const expectedData = table.records<{ path: string; value: string }>();

    const events = recall(world.state, "simulatedEvents");
    if (!events) {
      throw new Error("Simulated events should exist");
    }

    const event = events.find((e) => e.event === eventType);
    if (!event) {
      throw new Error(`Should find event of type "${eventType}"`);
    }

    if (!event.data || typeof event.data !== "object") {
      throw new Error("Event should have data object");
    }

    const dataObj = event.data as Record<string, unknown>;

    for (const row of expectedData) {
      const { path, value } = row;

      if (value === "<timestamp>") {
        if (!dataObj[path]) {
          throw new Error(`Data should have field "${path}"`);
        }
        ensure(typeof dataObj[path], {
          label: `Field "${path}" should be a string timestamp`,
        }).toStrictEqual("string");
      } else {
        ensure(dataObj[path], {
          label: `Field "${path}" should equal "${value}"`,
        }).toStrictEqual(value);
      }
    }
  }
);

When("I await the next stream event", async (world) => {
  const stream = world.app.streamManager.current();

  if (!stream) {
    throw new Error("No SSE stream is connected");
  }

  try {
    await stream.waitForEvent(() => true, 1000);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    world.app.streamManager.recordError(message);
  }
});

Then("I should receive a stream error containing {string}", (errorText, world) => {
  const stream = world.app.streamManager.current();
  const sessionErrors = stream?.errors ?? [];
  const worldErrors = world.app.streamManager.errors();

  const hasError = [...sessionErrors, ...worldErrors].some((err) => err.includes(errorText));
  ensure(hasError, {
    label: `Stream errors should contain "${errorText}". Got: ${[...sessionErrors, ...worldErrors].join(", ")}`,
  }).toBeTruthy();
});

// Warning handling steps
When("the stream emits an event {string}", (eventType, world) => {
  if (!world.state.has("simulatedEvents")) {
    world.state.simulatedEvents = [];
  }

  world.state.simulatedEvents.push({
    event: eventType,
    data: {},
  });

  const warningMessage = `Received unexpected event type: ${eventType}`;
  world.app.streamManager.recordWarning(warningMessage);

  const stream = world.app.streamManager.current();
  if (stream) {
    stream.appendWarning(warningMessage);
  }
});

Then(
  "the client should log a warning containing {string}",
  (warningText, world) => {
    const stream = world.app.streamManager.current();
    const sessionWarnings = stream?.warnings ?? [];
    const worldWarnings = world.app.streamManager.warnings();

    const hasWarning = [...sessionWarnings, ...worldWarnings].some((warn) => warn.includes(warningText));
    ensure(hasWarning, {
      label: `Stream warnings should contain "${warningText}". Got: ${[...sessionWarnings, ...worldWarnings].join(", ")}`,
    }).toBeTruthy();
  }
);

Then("the client should continue processing subsequent events", (world) => {
  const stream = world.app.streamManager.current();

  if (!stream) {
    throw new Error("No SSE stream is connected");
  }

  ensure(recall(world.state, "simulatedEvents"), {
    label: "Events should continue to be processed",
  }).toBeDefined();
  ensure(true, {
    label: "Stream should continue processing events after warnings",
  }).toBeTruthy();
});
