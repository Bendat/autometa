import { describe, expect, it } from "vitest";

import { columnPaths } from "../../internal";
import { ensure } from "../../ensure";

/* What `@autometa/http` reads through `./internal` is what a table matcher reads a column with. */

describe("the paths a column heading can read", () => {
  it.each<[string, readonly (readonly string[])[]]>([
    ["accessToken", [["accessToken"], ["accesstoken"]]],
    ["Access Token", [["Access Token"], ["accessToken"]]],
    ["access-token", [["access-token"], ["accessToken"]]],
    ["card.pin", [["card.pin"], ["card", "pin"], ["cardPin"]]],
    ["#", [["#"]]],
  ])("tries, for %s, the paths in order", (heading, paths) => {
    expect(columnPaths(heading)).toEqual(paths);
  });

  it.each(["accessToken", "Access Token", "access token", "ACCESS_TOKEN", "Access.Token"])("is how toMatchTable finds %s", (heading) => {
    expect(() => ensure([{ accessToken: "t-1" }]).toMatchTable([{ [heading]: "t-1" }])).not.toThrow();
  });
});
