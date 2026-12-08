import { httpSteps } from "@autometa/http/steps";
import { api } from "../node";

export const technical = api.module("technical", {
  use: [httpSteps],
});
