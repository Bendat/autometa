import { httpSteps } from "@autometa/autometa/http/steps";
import { api } from "../node";

export const technical = api.module("technical", {
  use: [httpSteps.with({ fields: { "response error": "error" } })],
});
