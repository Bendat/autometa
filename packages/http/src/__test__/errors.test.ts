import { DiagnosticError, isDiagnosticError } from "@autometa/errors";
import { describe, expect, it } from "vitest";
import { HTTPBuilderError } from "../builder-errors";
import { HTTPError } from "../errors";
import { HttpStepsError } from "../steps/errors";
import { IntrospectionRefusal } from "../introspection";
import type { HTTPRequest } from "../http-request";

// No view is installed in this file, so an error holds the request as it was given: a stand-in is enough.
const request = {} as HTTPRequest<unknown>;

describe("HTTPError", () => {
  it("is named by a string, not by its constructor (the ES build renames classes)", () => {
    // A subclass whose constructor has another name: the base's name must still be its own.
    class Renamed extends HTTPError {}
    expect(new HTTPError("boom", request).name).toBe("HTTPError");
    expect(new Renamed("boom", request).name).toBe("HTTPError");
  });
});

describe("HTTPBuilderError", () => {
  it("is a DiagnosticError: the code is in the message, the text is the detail", () => {
    const error = new HTTPBuilderError("AM4101", ".path({ ... }) has no value for {jobId}.");
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error.name).toBe("HTTPBuilderError");
    expect(error.code).toBe("AM4101");
    expect(error.detail).toBe(".path({ ... }) has no value for {jobId}.");
    expect(error.message).toBe("AM4101: .path({ ... }) has no value for {jobId}.");
    expect(error.exitCode).toBeUndefined();
    expect(error.docs).toBe("https://bendat.github.io/autometa/docs/reference/error-codes#am4101");
    expect(isDiagnosticError(error)).toBe(true);
  });
});

describe("HttpStepsError", () => {
  it("writes the code, the location and the text as AM4501: file: text, with the detail after the code", () => {
    const error = new HttpStepsError("AM4501", "an action must specify exactly one target", {
      location: "src\\packs\\orders.http-steps.ts:9",
    });
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error.name).toBe("HttpStepsError");
    expect(error.message).toBe("AM4501: src/packs/orders.http-steps.ts:9: an action must specify exactly one target");
    expect(error.detail).toBe("src/packs/orders.http-steps.ts:9: an action must specify exactly one target");
    expect(error.location).toBe("src/packs/orders.http-steps.ts:9");
  });

  it("without a location, the message is the code and the text", () => {
    const error = new HttpStepsError("AM4502", "no responses map");
    expect(error.message).toBe("AM4502: no responses map");
    expect(error.detail).toBe("no responses map");
    expect(error.location).toBeUndefined();
  });
});

describe("IntrospectionRefusal", () => {
  it("is a DiagnosticError named for itself, with AM1108 in the message", () => {
    const error = new IntrospectionRefusal("Sending an HTTP GET request", undefined);
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error.name).toBe("IntrospectionRefusal");
    expect(error.code).toBe("AM1108");
    expect(error.message).toMatch(/^AM1108: Sending an HTTP GET request needs a running scenario, /u);
    expect(error.detail).toBe(error.message.slice("AM1108: ".length));
    expect(error.exitCode).toBeUndefined();
  });
});
