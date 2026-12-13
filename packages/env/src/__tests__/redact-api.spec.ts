import { afterEach, describe, expect, it } from "vitest";

import { sharedState } from "@autometa/errors";

import { clearSecrets, redact, registerSecrets } from "../redact";

describe("the published redact", () => {
  afterEach(() => clearSecrets());

  it("is the one redactor, readable by a package that does not import this one", () => {
    const published = sharedState<{ readonly redact: (text: string) => string }>(
      "@autometa/env/redact-api",
      1,
      "@autometa/test"
    ).read();
    expect(published?.redact).toBe(redact);

    registerSecrets({ API_PIN: "hunter2-pin-value" });
    expect(published?.redact("pin=hunter2-pin-value")).toBe("pin=‹API_PIN›");
  });
});
