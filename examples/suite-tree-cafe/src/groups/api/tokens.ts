import { token, type HttpClient } from "@autometa/autometa";

/** What the api group adds to the world. Written, not read from the node: the classes the node provides depend on it. */
export const loyaltyApi = token<HttpClient>("loyaltyApi");
