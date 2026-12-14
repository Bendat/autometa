import { HTTP } from "@autometa/autometa";
import { registerSecrets } from "@autometa/autometa/env";
import { env, stub } from "../../../tokens";

/**
 * A barista signed in: the token the cafe handed out, kept for the feature file. It signs in once for each feature file
 * (Karate's callonce): `static scope` says so, and `init()` is awaited before anything reads the session.
 */
// #region class
export class BaristaSession {
  static scope = "feature" as const;
  static deps = [env, stub] as const;

  token = "";

  constructor(
    private readonly env: { readonly CAFE_URL?: string | undefined; readonly CAFE_API_KEY: string },
    private readonly stub: { readonly url: string }
  ) {}

  async init(): Promise<void> {
    const signIn = HTTP.create({ baseUrl: this.env.CAFE_URL ?? this.stub.url, headers: { "api-key": this.env.CAFE_API_KEY } });
    const signedIn = await signIn.route("auth", "tokens").data({ user: "maya" }).returns<{ token: string }>().post();
    // A token is a credential the env does not declare: register it, so output and reports show ‹BARISTA_TOKEN›.
    registerSecrets({ BARISTA_TOKEN: signedIn.data.token });
    this.token = signedIn.data.token;
  }
}
// #endregion class
