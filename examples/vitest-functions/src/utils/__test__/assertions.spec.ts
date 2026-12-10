import { describe, it, expect, vi } from "vitest";
import { ensure, type HTTPResponse } from "@autometa/core";
import { requireResponse, toPathExpectations, jsonAssertions, responseAssertions, type AssertionContext } from "../assertions";

describe("assertions utils", () => {
  describe("requireResponse", () => {
    it("returns lastResponse if present", () => {
      const response = {} as HTTPResponse<unknown>;
      expect(requireResponse({ lastResponse: response })).toBe(response);
    });

    it("throws if lastResponse is missing", () => {
      expect(() => requireResponse({ lastResponse: undefined })).toThrow("No HTTP response recorded");
    });
  });

  describe("toPathExpectations", () => {
    it("converts table records to expectations", () => {
      const records = [
        { path: "a.b", value: "123" },
        { path: "c", value: "true" },
      ];
      const expectations = toPathExpectations(records);
      expect(expectations).toEqual([
        { path: "a.b", value: 123 },
        { path: "c", value: true },
      ]);
    });

    it("throws if path is missing", () => {
      const records = [{ value: "123" }];
      expect(() => toPathExpectations(records)).toThrow('missing a "path" column');
    });

    it("throws if path is empty", () => {
      const records = [{ path: "   ", value: "123" }];
      expect(() => toPathExpectations(records)).toThrow('contains an empty "path" value');
    });
  });

  describe("the facets", () => {
    describe("json", () => {
      it("validates json paths", () => {
        const ensureMock = Object.assign(
          vi.fn().mockReturnValue({
            toBeDefined: vi.fn().mockReturnThis(),
            value: { a: 1, b: "test" },
            toEqual: vi.fn(),
            toStrictEqual: vi.fn(),
            toBeTruthy: vi.fn(),
            toBeInstanceOf: vi.fn().mockReturnThis(),
          }),
          {
            always: vi.fn().mockReturnValue({
              toBeDefined: vi.fn().mockReturnThis(),
              value: { a: 1, b: "test" },
            }),
          }
        );
        
        const client = { lastResponseBody: { a: 1, b: "test" } };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const assertions = jsonAssertions({ ensure: ensureMock as any, isNot: false }, client);

        assertions.contains([{ path: "a", value: 1 }]);

        expect(ensureMock).toHaveBeenCalled();
      });

      it("validates timestamp placeholder", () => {
        const ensureMock = Object.assign(
          vi.fn().mockReturnValue({
            toBeDefined: vi.fn().mockReturnThis(),
            value: { created: "2023-01-01" },
            toStrictEqual: vi.fn(),
            toBeTruthy: vi.fn(),
            toEqual: vi.fn(),
            toBeInstanceOf: vi.fn().mockReturnThis(),
          }),
          {
            always: vi.fn().mockReturnValue({
              toBeDefined: vi.fn().mockReturnThis(),
              value: { created: "2023-01-01" },
            }),
          }
        );

        const client = { lastResponseBody: { created: "2023-01-01" } };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const assertions = jsonAssertions({ ensure: ensureMock as any, isNot: false }, client);

        assertions.contains([{ path: "created", value: { __placeholder: "timestamp" } }]);

        expect(ensureMock).toHaveBeenCalled();
      });
    });
  });

  describe("under ensure.not, with a real ensure", () => {
    // What the suite's world hands a facet: `ensure` is already negated under `not`, and `always` is not.
    const positive: AssertionContext = { isNot: false, ensure: Object.assign(ensure, { always: ensure }) as never };
    const negated: AssertionContext = {
      isNot: true,
      ensure: Object.assign(((value: unknown, options?: never) => ensure(value, options).not) as never, { always: ensure }) as never,
    };
    const ok = { status: 200, headers: { "content-type": "application/json" }, data: { a: 1 } } as unknown as HTTPResponse<unknown>;

    it("response.hasStatus passes for the status it is, and for a status it is not under not", () => {
      const client = { lastResponse: ok };
      responseAssertions(positive, client).hasStatus(200);
      responseAssertions(negated, client).hasStatus(404);
      expect(() => responseAssertions(positive, client).hasStatus(404)).toThrow();
      expect(() => responseAssertions(negated, client).hasStatus(200)).toThrow();
    });

    it("json.contains inverts the comparison and not the precondition", () => {
      const client = { lastResponseBody: { a: 1 } };
      jsonAssertions(positive, client).contains([{ path: "a", value: 1 }]);
      jsonAssertions(negated, client).contains([{ path: "a", value: 2 }]);
      expect(() => jsonAssertions(negated, client).contains([{ path: "a", value: 1 }])).toThrow();
      // a missing body fails the precondition either way
      expect(() => jsonAssertions(negated, {}).contains([{ path: "a", value: 2 }])).toThrow();
    });
  });
});
