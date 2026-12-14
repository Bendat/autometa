import { token, type HttpClient, type Provided } from "@autometa/autometa";

/** What the api group adds to the world. Written, not read from the node: the classes the node provides depend on it. */
export const loyaltyApi = token<HttpClient>("loyaltyApi");
export type LoyaltyApi = Provided<typeof loyaltyApi>;
