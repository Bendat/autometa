import type { HttpClient } from "@autometa/http/runner";

/** The client of the bills service, built from the HTTP client of the module that owns it. */
export class BillsClient {
  constructor(private readonly http: HttpClient) {}

  /** What the bills service says is owed. The module's `http` already ends in `/bills`, so the route is `total`. */
  async total(): Promise<{ readonly total: number; readonly path: string }> {
    const response = await this.http.route("total").returns<{ total: number; path: string }>().get();
    return response.data;
  }
}
