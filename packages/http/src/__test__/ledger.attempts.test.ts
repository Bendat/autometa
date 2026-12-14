import { sharedState } from "@autometa/errors";
import { AsyncLocalStorage } from "node:async_hooks";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { checkHaveStatus } from "../assertions/http-checks";
import { HTTP } from "../http";
import type { HTTPRequest } from "../http-request";
import { HTTP_EXCHANGE_MEDIA_TYPE } from "../ledger/record";
import { lastHttpResponse, ledgerPlugin, scenarioExchanges } from "../ledger/ledger";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

/**
 * A retried scenario runs its attempts on one pickle, and the executor gives each attempt a token of its own on the
 * attachment context. These tests stand in for the executor's attach API the way the other ledger tests do, and
 * give the context an `attempt` as the executor does, so they pin what the ledger does with it: each attempt starts
 * with an empty ledger, and the attachments (which coverage and the report count) are still made for every attempt.
 */
interface FakeContext {
  readonly pickle: { id: string };
  readonly attempt?: object;
  readonly step: { id: string; keyword: string; text: string };
}

const attachApi = sharedState<unknown>("@autometa/executor/attach-api", 1, "@autometa/http");
const storage = new AsyncLocalStorage<{ context: FakeContext; closed: boolean }>();
let attachedMediaTypes: string[] = [];

beforeEach(() => {
  attachedMediaTypes = [];
  attachApi.set({
    tryGetAttachmentContext: () => {
      const active = storage.getStore();
      return active && !active.closed ? active.context : undefined;
    },
    attach: async (_body: string, mediaType: string) => {
      const active = storage.getStore();
      if (active && !active.closed) {
        attachedMediaTypes.push(mediaType);
      }
    },
  });
});
afterEach(() => {
  attachApi.clear();
});

/** One scenario run: a pickle the attempts share, as `scheduleScenario` makes one per run. */
function scenario(id = "pickle-1") {
  const pickle = { id };
  /** Runs `run` as a step of a new attempt, or of `attempt` when it is given (a later step of the same attempt). */
  return {
    pickle,
    attempt: async <T>(run: (step: <S>(inner: () => Promise<S>) => Promise<S>) => Promise<T>): Promise<T> => {
      const attempt = {};
      const step = async <S>(inner: () => Promise<S>): Promise<S> => {
        const active = { context: { pickle, attempt, step: { id: "s", keyword: "When ", text: "I call" } }, closed: false };
        try {
          return await storage.run(active, inner);
        } finally {
          active.closed = true;
        }
      };
      return run(step);
    },
  };
}

function clientOf(statuses: number[]) {
  let call = 0;
  const transport: HTTPTransport = {
    async send<TRequest, TResponse>(
      _request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      const status = statuses[Math.min(call, statuses.length - 1)] ?? 200;
      call += 1;
      return {
        status: status as StatusCode,
        statusText: "",
        headers: { "content-type": "application/json" },
        data: { call } as unknown as TResponse,
      };
    },
  };
  return HTTP.create({ transport, plugins: [ledgerPlugin()] }).url("https://api.example.test");
}

describe("the ledger of a retried scenario", () => {
  it("starts each attempt empty: the second attempt does not see the first attempt's call", async () => {
    const http = clientOf([500, 200]);
    const run = scenario();

    await run.attempt(async (step) => {
      await step(() => http.route("jobs").post({}));
      await step(async () => {
        expect(scenarioExchanges()).toHaveLength(1);
      });
    });

    await run.attempt(async (step) => {
      await step(async () => {
        expect(scenarioExchanges()).toEqual([]);
      });
      await step(() => http.route("orders").get());
      await step(async () => {
        const seen = scenarioExchanges();
        expect(seen).toHaveLength(1);
        expect(seen[0]?.method).toBe("GET");
      });
    });
  });

  it("answers lastHttpResponse from the running attempt: a call only the first attempt made is not found", async () => {
    const http = clientOf([200, 201]);
    const run = scenario();

    await run.attempt(async (step) => {
      await step(() => http.route("jobs").post({}));
    });

    await run.attempt(async (step) => {
      await step(async () => {
        expect(() => lastHttpResponse({ method: "POST", path: "/jobs" })).toThrow(/no HTTP exchange in this scenario matches/);
      });
      await step(() => http.route("jobs").post({}));
      await step(async () => {
        checkHaveStatus(lastHttpResponse({ method: "POST", path: "/jobs" }), 201);
      });
    });
  });

  it("lists only the failing attempt's calls when a query finds nothing", async () => {
    const http = clientOf([200]);
    const run = scenario();

    await run.attempt(async (step) => {
      await step(() => http.route("first-attempt-only").get());
    });

    await run.attempt(async (step) => {
      await step(() => http.route("second").get());
      await step(async () => {
        let message = "";
        try {
          lastHttpResponse({ method: "DELETE" });
        } catch (error) {
          message = (error as Error).message;
        }
        expect(message).toContain("this exchange");
        expect(message).not.toContain("first-attempt-only");
      });
    });
  });

  it("keeps the steps of one attempt together: a later step sees an earlier step's call", async () => {
    const http = clientOf([200]);
    const run = scenario();

    await run.attempt(async (step) => {
      await step(() => http.route("jobs").post({}));
      await step(async () => {
        expect(lastHttpResponse({ method: "POST", path: "/jobs" }).status).toBe(200);
      });
    });
  });

  it("still attaches a record for every attempt's call, which is what coverage and the report count", async () => {
    const http = clientOf([500, 200]);
    const run = scenario();

    await run.attempt(async (step) => {
      await step(() => http.route("jobs").post({}));
    });
    await run.attempt(async (step) => {
      await step(() => http.route("jobs").post({}));
    });

    expect(attachedMediaTypes.filter((type) => type === HTTP_EXCHANGE_MEDIA_TYPE)).toHaveLength(2);
  });

  it("keeps a context without an attempt (a runner that has none) keyed by the pickle, as before", async () => {
    const http = clientOf([200]);
    const pickle = { id: "pickle-1" };
    const stepOf = async <S>(inner: () => Promise<S>): Promise<S> => {
      const active = { context: { pickle, step: { id: "s", keyword: "When ", text: "I call" } } as FakeContext, closed: false };
      try {
        return await storage.run(active, inner);
      } finally {
        active.closed = true;
      }
    };

    await stepOf(() => http.route("jobs").post({}));
    await stepOf(async () => {
      expect(scenarioExchanges()).toHaveLength(1);
    });
  });
});
