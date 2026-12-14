import type { HttpClient } from "@autometa/autometa";
import { http } from "../../../tokens";

/**
 * The client of the bills service, built from the HTTP client of the module that owns it: the `http` the class is given is
 * the one its node sees, which for the bills module is the overridden one (`bills/node.ts`).
 */
// #region class
export class BillsClient {
  static deps = [http] as const;

  constructor(private readonly http: HttpClient) {}

  /** What the bills service says is owed. The module's `http` already ends in `/bills`, so the route is `total`. */
  async total(): Promise<{ readonly total: number; readonly path: string }> {
    const response = await this.http.route("total").returns<{ total: number; path: string }>().get();
    return response.data;
  }
}
// #endregion class
